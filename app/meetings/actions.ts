"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { returnPath } from "@/lib/return-to";
import { db } from "@/lib/db";
import { canAccessLead } from "@/lib/lead-stages";
import { canAccessProject } from "@/lib/projects";
import { APP_TIME_ZONE } from "@/lib/tasks";
import {
  canCancelMeeting, canCompleteMeeting, canEditMeeting, canManageMeeting, canMarkMissed, canRespond, canAccessMeeting, dealMeetingNote,
  dealMeetingScheduledNote, diffPeople, formatMeetingRange, meetingChanges, meetingNotice, validateMeeting, validateOutcome, validateReason, type MeetingForm,
} from "@/lib/meetings";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");

function readForm(f: FormData): MeetingForm {
  return { title: g(f, "title"), agenda: g(f, "agenda"), start: g(f, "start"), durationMinutes: g(f, "durationMinutes"), guests: g(f, "guests"), colleagueIds: f.getAll("colleagueIds").map(String) };
}
const keepOf = (f: FormData, extra: Record<string, string> = {}): Record<string, string> => ({
  title: g(f, "title"), agenda: g(f, "agenda"), start: g(f, "start"), durationMinutes: g(f, "durationMinutes"), guests: g(f, "guests"),
  colleagueIds: f.getAll("colleagueIds").map(String).join(","), clientToken: g(f, "clientToken"), ...extra,
});

/** The colleagues must be real, active people. Anything else the client sent is dropped and refused. */
async function loadColleagues(ids: string[], organizerId: string) {
  const wanted = ids.filter((i) => i !== organizerId);
  const rows = wanted.length ? await db.user.findMany({ where: { id: { in: wanted }, status: "ACTIVE" }, select: { id: true, email: true, displayName: true } }) : [];
  return { rows, missing: wanted.length - rows.length };
}

const when = (m: { startsAt: Date; endsAt: Date }) => formatMeetingRange(m.startsAt, m.endsAt, APP_TIME_ZONE);

export async function scheduleMeeting(formData: FormData) {
  const user = await requireUser();
  const leadId = g(formData, "leadId").slice(0, 60), projectId = g(formData, "projectId").slice(0, 60);
  const token = g(formData, "clientToken");
  const link = { ...(leadId ? { leadId } : {}), ...(projectId ? { projectId } : {}) };
  const fail = (m: string): never => back("/meetings/new", "error", m, keepOf(formData, link));
  if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");

  const dup = await db.meeting.findUnique({ where: { clientToken: token }, select: { id: true, organizerId: true } });
  if (dup) {
    if (dup.organizerId !== user.id) fail("Could not submit the form.");
    redirect(`/meetings/${dup.id}`);
  }

  const v = validateMeeting(readForm(formData), new Date(), APP_TIME_ZONE);
  if (!v.ok) return fail(v.error);

  // Links are checked on the server: the person must already be able to open that deal or project.
  let lead: { id: string; organizationName: string } | null = null;
  if (leadId) {
    const l = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, organizationName: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } });
    if (!l || !canAccessLead(user, l)) return fail("That deal could not be found.");
    lead = { id: l.id, organizationName: l.organizationName };
  }
  if (projectId) {
    const p = await db.project.findUnique({ where: { id: projectId }, select: { id: true, ownerId: true, createdById: true, departmentId: true, status: true, members: { select: { userId: true } } } });
    if (!p || !canAccessProject(user, p)) return fail("That project could not be found.");
  }
  const colleagues = await loadColleagues(v.value.colleagueIds, user.id);
  if (colleagues.missing > 0) return fail("One of the people you chose is no longer available. Review the list and try again.");
  const guests = v.value.guests.filter((x) => x.email !== user.email.toLowerCase() && !colleagues.rows.some((c) => c.email.toLowerCase() === x.email));
  if (colleagues.rows.length + guests.length === 0) return fail("Invite at least one other person.");

  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const m = await tx.meeting.create({
        data: {
          title: v.value.title, agenda: v.value.agenda, startsAt: v.value.startsAt, endsAt: v.value.endsAt, organizerId: user.id, clientToken: token,
          leadId: lead?.id ?? null, projectId: projectId || null,
          participants: { create: [
            { userId: user.id, email: user.email.toLowerCase(), name: user.displayName, response: "ACCEPTED", respondedAt: new Date() },
            ...colleagues.rows.map((c) => ({ userId: c.id, email: c.email.toLowerCase(), name: c.displayName })),
            ...guests.map((x) => ({ email: x.email, name: x.name })),
          ] },
        },
        select: { id: true },
      });
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: "scheduled", note: `${colleagues.rows.length} colleague(s), ${guests.length} outside guest(s)` } });
      for (const c of colleagues.rows) {
        await tx.notification.create({ data: { userId: c.id, type: "meeting.invited", title: meetingNotice.invited(v.value.title, when(v.value)), meetingId: m.id } });
      }
      if (lead) {
        await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: user.id, type: "NOTE", summary: dealMeetingScheduledNote(v.value.title, when(v.value), user.displayName) } });
        await tx.lead.updateMany({ where: { id: lead.id }, data: { lastActivityAt: new Date() } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "meeting.schedule", resourceType: "meeting", resourceId: m.id, outcome: "success", metadata: { colleagues: colleagues.rows.length, guests: guests.length, ...(lead ? { leadId: lead.id } : {}), ...(projectId ? { projectId } : {}) } } });
      return m.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.meeting.findUnique({ where: { clientToken: token }, select: { id: true, organizerId: true } });
      if (again && again.organizerId === user.id) redirect(`/meetings/${again.id}`);
    }
    console.error("scheduleMeeting failed", e);
    return fail("The meeting could not be saved. Nothing was created; please try again.");
  }
  revalidatePath("/meetings"); revalidatePath("/");
  if (lead) revalidatePath(`/deals/${lead.id}`);
  redirect(`/meetings/${id!}?ok=${encodeURIComponent("Meeting scheduled. Invitations and the Google Meet link are on their way.")}`);
}

async function loadFor(id: string) {
  return db.meeting.findUnique({
    where: { id },
    select: {
      id: true, title: true, agenda: true, startsAt: true, endsAt: true, status: true, organizerId: true, leadId: true, version: true, outcome: true,
      participants: { select: { id: true, userId: true, email: true, name: true, response: true } },
    },
  });
}

/** Change the title, agenda, time or people. A moved meeting asks everyone to confirm again; Google emails the update itself. */
export async function editMeeting(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = `/meetings/${encodeURIComponent(id)}`;
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canManageMeeting(user, m)) back(path, "error", "Only the person who created this meeting, or an administrator, can change it.");
  const now = new Date();
  if (!canEditMeeting(m, now)) back(path, "error", "This meeting can no longer be changed.");
  const editPath = `${path}/edit`;
  const fail = (msg: string): never => back(editPath, "error", msg, keepOf(formData));
  if (Number(g(formData, "version")) !== m.version) fail("This meeting changed since you opened it. Review it and try again.");

  const v = validateMeeting(readForm(formData), now, APP_TIME_ZONE, { isEdit: true });
  if (!v.ok) return fail(v.error);
  // An administrator may edit someone else's meeting: the people list is always built around the CREATOR, never the editor.
  const creator = await db.user.findUnique({ where: { id: m.organizerId }, select: { id: true, email: true, displayName: true } });
  if (!creator) return fail("The person who created this meeting no longer exists.");
  const colleagues = await loadColleagues(v.value.colleagueIds, creator.id);
  if (colleagues.missing > 0) return fail("One of the people you chose is no longer available. Review the list and try again.");
  const guests = v.value.guests.filter((x) => x.email !== creator.email.toLowerCase() && !colleagues.rows.some((c) => c.email.toLowerCase() === x.email));
  if (colleagues.rows.length + guests.length === 0) return fail("Invite at least one other person.");

  const after = [
    { userId: creator.id as string | null, email: creator.email.toLowerCase(), name: creator.displayName },
    ...colleagues.rows.map((c) => ({ userId: c.id as string | null, email: c.email.toLowerCase(), name: c.displayName })),
    ...guests.map((x) => ({ userId: null as string | null, email: x.email, name: x.name })),
  ];
  const diff = diffPeople(m.participants, after);
  const ch = meetingChanges(m, { title: v.value.title, agenda: v.value.agenda, startsAt: v.value.startsAt, endsAt: v.value.endsAt });
  if (!ch.any && diff.added.length === 0 && diff.removed.length === 0) back(path, "ok", "Nothing was changed.");

  try {
    await db.$transaction(async (tx) => {
      // Guarded on status and version: someone else's change in the meantime wins and this one is refused, not merged blindly.
      const upd = await tx.meeting.updateMany({
        where: { id: m.id, status: "SCHEDULED", version: m.version },
        data: {
          title: v.value.title, agenda: v.value.agenda, startsAt: v.value.startsAt, endsAt: v.value.endsAt,
          version: { increment: 1 }, syncStatus: "PENDING", syncAttempts: 0, syncAttemptedAt: null, syncError: null,
          ...(ch.time ? { reminderSentAt: null } : {}),
        },
      });
      if (upd.count !== 1) throw new Error("STALE");
      if (diff.removed.length) await tx.meetingParticipant.deleteMany({ where: { meetingId: m.id, email: { in: diff.removed } } });
      for (const p of after.filter((x) => diff.added.includes(x.email))) {
        await tx.meetingParticipant.create({ data: { meetingId: m.id, userId: p.userId, email: p.email, name: p.name } });
      }
      // A move voids earlier answers: everyone except the organizer confirms the new time.
      if (ch.time) await tx.meetingParticipant.updateMany({ where: { meetingId: m.id, userId: { not: creator.id }, email: { in: diff.kept } }, data: { response: "PENDING", respondedAt: null } });

      const range = when(v.value);
      const notes = [user.id !== m.organizerId ? "by an administrator" : "", ch.time ? `moved from ${when(m)} to ${range}` : "", ch.title ? "title changed" : "", ch.agenda ? "agenda changed" : "", diff.added.length ? `${diff.added.length} added` : "", diff.removed.length ? `${diff.removed.length} removed` : ""].filter(Boolean).join(", ");
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: ch.time ? "rescheduled" : "changed", note: notes } });
      const idOf = (email: string) => after.find((x) => x.email === email)?.userId ?? m.participants.find((x) => x.email === email)?.userId ?? null;
      for (const email of diff.added) { const u = idOf(email); if (u && u !== user.id) await tx.notification.create({ data: { userId: u, type: "meeting.invited", title: meetingNotice.invited(v.value.title, range), meetingId: m.id } }); }
      for (const email of diff.removed) { const u = idOf(email); if (u && u !== user.id) await tx.notification.create({ data: { userId: u, type: "meeting.removed", title: meetingNotice.removed(m.title) } }); }
      for (const email of diff.kept) {
        const u = idOf(email);
        if (!u || u === user.id || !ch.any) continue;
        await tx.notification.create({ data: { userId: u, type: ch.time ? "meeting.rescheduled" : "meeting.changed", title: ch.time ? meetingNotice.rescheduled(v.value.title, range) : meetingNotice.changed(v.value.title), meetingId: m.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "meeting.update", resourceType: "meeting", resourceId: m.id, outcome: "success", metadata: { onBehalfOfCreator: user.id !== m.organizerId, time: ch.time, from: ch.time ? m.startsAt.toISOString() : undefined, to: ch.time ? v.value.startsAt.toISOString() : undefined, title: ch.title, agenda: ch.agenda, added: diff.added.length, removed: diff.removed.length } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") fail("This meeting changed since you opened it. Review it and try again.");
    console.error("editMeeting failed", e);
    return fail("That could not be saved. Nothing was changed.");
  }
  revalidatePath(path); revalidatePath("/meetings");
  back(path, "ok", ch.time ? "Meeting moved. Everyone is asked to confirm the new time." : "Meeting updated.");
}

export async function cancelMeeting(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = returnPath(formData, `/meetings/${encodeURIComponent(id)}`);
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canManageMeeting(user, m)) back(path, "error", "Only the person who created this meeting, or an administrator, can cancel it.");
  if (!canCancelMeeting(m)) back(path, "error", "This meeting is already closed.");
  const reason = validateReason(g(formData, "reason"), "a reason for cancelling");
  if (!reason.ok) back(path, "error", reason.error);
  try {
    await db.$transaction(async (tx) => {
      const upd = await tx.meeting.updateMany({
        where: { id: m.id, status: "SCHEDULED" },
        data: { status: "CANCELLED", outcome: reason.value, version: { increment: 1 }, syncStatus: "PENDING", syncAttempts: 0, syncAttemptedAt: null, syncError: null },
      });
      if (upd.count !== 1) throw new Error("STALE");
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: "cancelled", note: `${user.id !== m.organizerId ? "By an administrator. " : ""}${reason.value}` } });
      for (const p of m.participants) if (p.userId && p.userId !== user.id) await tx.notification.create({ data: { userId: p.userId, type: "meeting.cancelled", title: meetingNotice.cancelled(m.title), meetingId: m.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "meeting.cancel", resourceType: "meeting", resourceId: m.id, outcome: "success", metadata: { onBehalfOfCreator: user.id !== m.organizerId } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This meeting changed since you opened it.");
    console.error("cancelMeeting failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path); revalidatePath("/meetings"); revalidatePath("/");
  back(path, "ok", "Meeting cancelled. Everyone is told, and Google removes it from their calendars.");
}

/** Record that the meeting was held and what was decided. For a deal meeting the outcome is added to the deal's history and restarts its quiet-time clock. */
export async function completeMeeting(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = returnPath(formData, `/meetings/${encodeURIComponent(id)}`);
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canManageMeeting(user, m)) back(path, "error", "Only the person who created this meeting, or an administrator, can record the outcome.");
  if (!canCompleteMeeting(m, new Date())) back(path, "error", "The outcome can be recorded once the meeting has started.");
  const o = validateOutcome(g(formData, "outcome"), true);
  if (!o.ok) back(path, "error", o.error);
  try {
    await db.$transaction(async (tx) => {
      const upd = await tx.meeting.updateMany({ where: { id: m.id, status: "SCHEDULED" }, data: { status: "COMPLETED", outcome: o.value } });
      if (upd.count !== 1) throw new Error("STALE");
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: "completed", note: "Outcome recorded" } });
      if (m.leadId) {
        await tx.leadInteraction.create({ data: { leadId: m.leadId, actorId: user.id, type: "MEETING", summary: dealMeetingNote(m.title, o.value, user.displayName) } });
        await tx.lead.updateMany({ where: { id: m.leadId }, data: { lastActivityAt: new Date() } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "meeting.complete", resourceType: "meeting", resourceId: m.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This meeting changed since you opened it.");
    console.error("completeMeeting failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path); revalidatePath("/meetings"); revalidatePath("/");
  if (m.leadId) revalidatePath(`/deals/${m.leadId}`);
  back(path, "ok", "Outcome recorded.");
}

export async function markMeetingMissed(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = returnPath(formData, `/meetings/${encodeURIComponent(id)}`);
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canManageMeeting(user, m)) back(path, "error", "Only the person who created this meeting, or an administrator, can do this.");
  if (!canMarkMissed(m, new Date())) back(path, "error", "A meeting can be marked as not held only after its planned end.");
  const o = validateOutcome(g(formData, "outcome"), false);
  if (!o.ok) back(path, "error", o.error);
  try {
    await db.$transaction(async (tx) => {
      const upd = await tx.meeting.updateMany({ where: { id: m.id, status: "SCHEDULED" }, data: { status: "MISSED", outcome: o.value } });
      if (upd.count !== 1) throw new Error("STALE");
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: "missed", note: o.value } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "meeting.missed", resourceType: "meeting", resourceId: m.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This meeting changed since you opened it.");
    console.error("markMeetingMissed failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path); revalidatePath("/meetings"); revalidatePath("/");
  back(path, "ok", "Recorded as not held.");
}

/** A colleague answers for themselves. This is a courtesy answer to the organizer: it is not an acknowledgement of work and proves nothing about attendance. */
export async function respondToMeeting(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = `/meetings/${encodeURIComponent(id)}`;
  const answer = g(formData, "answer");
  if (answer !== "ACCEPTED" && answer !== "DECLINED") back(path, "error", "Choose whether you can attend.");
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canRespond(user, m)) back(path, "error", "You cannot answer for this meeting.");
  if (m.status !== "SCHEDULED") back(path, "error", "This meeting is closed.");
  try {
    await db.$transaction(async (tx) => {
      // Only the viewer's own row, found by their own user id: a forged form cannot answer for someone else.
      const upd = await tx.meetingParticipant.updateMany({ where: { meetingId: m.id, userId: user.id }, data: { response: answer, respondedAt: new Date() } });
      if (upd.count !== 1) throw new Error("STALE");
      await tx.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: answer === "ACCEPTED" ? "accepted" : "declined" } });
      await tx.notification.create({ data: { userId: m.organizerId, type: "meeting.response", title: (answer === "ACCEPTED" ? meetingNotice.accepted : meetingNotice.declined)(user.displayName, m.title), meetingId: m.id } });
    });
  } catch (e) {
    console.error("respondToMeeting failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path); revalidatePath("/meetings");
  back(path, "ok", answer === "ACCEPTED" ? "The organizer is told you will attend." : "The organizer is told you cannot attend.");
}

/** After retries stopped: send the meeting to Google again. */
export async function retryCalendar(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id").slice(0, 60), path = `/meetings/${encodeURIComponent(id)}`;
  const m = await loadFor(id);
  if (!m || !canAccessMeeting(user, m)) redirect("/meetings");
  if (!canManageMeeting(user, m)) back(path, "error", "Only the person who created this meeting, or an administrator, can do this.");
  await db.meeting.updateMany({ where: { id: m.id, syncStatus: { not: "SYNCED" } }, data: { syncStatus: "PENDING", syncAttempts: 0, syncAttemptedAt: null, syncError: null } });
  await db.meetingEvent.create({ data: { meetingId: m.id, actorId: user.id, type: "calendar_retry" } });
  revalidatePath(path);
  back(path, "ok", "Sending to Google Calendar again.");
}
