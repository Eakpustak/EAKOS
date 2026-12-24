"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { returnPath } from "@/lib/return-to";
import { db } from "@/lib/db";
import { canAccessTask, parseDueDate, todayStr } from "@/lib/tasks";
import {
  SALES_SLUG, HANDOVER_TIMELINE_EVENTS, canAccessLead, canHandOverLead, handoverSentNote, handoverTimelineNote,
} from "@/lib/leads";
import { canAccessHandover, decide, MAX_TEXT, parseReceiverChoice, type HandoverAction } from "@/lib/handovers";
import { handoverStop } from "@/lib/feasibility";
import { decideHandoverAcceptance } from "@/lib/workflow";
import { applyEffects, createProjectFromHandover } from "@/lib/workflow-server";
import { resolveProjectOwner } from "@/lib/projects";
import { decideReceiverChange, receiverChangedText } from "@/lib/reassign";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`${path}?${params.toString()}`);
}

const createSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long (max 200)"),
  context: z.string().trim().min(1, "Add the context the receiver needs").max(MAX_TEXT, `Context is too long (max ${MAX_TEXT})`),
  deliverable: z.string().trim().min(1, "Say what you expect to be delivered").max(2000, "Expected deliverable is too long (max 2000)"),
  fromDepartmentId: z.string().min(1, "Choose the department you are handing over from"),
  receiver: z.string().min(1, "Choose who should receive this"),
  dueAt: z.string().optional(),
  linkedTaskId: z.string().optional(),
  leadId: z.string().optional(),
  clientToken: z.string().min(8).max(80),
});

export async function createHandover(formData: FormData) {
  const user = await requireUser();
  const raw = {
    title: String(formData.get("title") ?? ""),
    context: String(formData.get("context") ?? ""),
    deliverable: String(formData.get("deliverable") ?? ""),
    fromDepartmentId: String(formData.get("fromDepartmentId") ?? ""),
    receiver: String(formData.get("receiver") ?? ""),
    dueAt: String(formData.get("dueAt") ?? "") || undefined,
    linkedTaskId: String(formData.get("linkedTaskId") ?? "") || undefined,
    leadId: String(formData.get("leadId") ?? "") || undefined,
    clientToken: String(formData.get("clientToken") ?? ""),
  };
  const keep = {
    title: raw.title, context: raw.context, deliverable: raw.deliverable,
    fromDepartmentId: raw.fromDepartmentId, receiver: raw.receiver,
    dueAt: raw.dueAt ?? "", linkedTaskId: raw.linkedTaskId ?? "", leadId: raw.leadId ?? "", clientToken: raw.clientToken,
  };
  const fail = (msg: string): never => back("/handovers/new", "error", msg, keep);

  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.issues[0].message);
  const d = parsed.data!;

  // Retry-safe: the same form submission never creates a second handover.
  const existing = await db.handover.findUnique({ where: { clientToken: d.clientToken } });
  if (existing) {
    if (existing.senderId !== user.id) fail("Could not create the handover.");
    redirect(`/handovers/${existing.id}`);
  }

  // The sender must really belong to the department they hand over from.
  if (!user.memberships.some((m) => m.departmentId === d.fromDepartmentId)) {
    fail("You can only hand over on behalf of a department you belong to.");
  }
  const choice = parseReceiverChoice(d.receiver);
  if (!choice) fail("Choose who should receive this.");
  const { toDepartmentId, receiverId } = choice!;
  if (toDepartmentId === d.fromDepartmentId) fail("A handover must go to a different department. Use a task for work inside your own department.");
  if (receiverId === user.id) fail("You cannot hand over to yourself.");

  // Receiver must be an active member of the receiving department (never trust the posted IDs).
  const receiver = await db.user.findUnique({
    where: { id: receiverId },
    select: { id: true, displayName: true, status: true, memberships: { where: { departmentId: toDepartmentId }, select: { id: true } } },
  });
  if (!receiver || receiver.status !== "ACTIVE" || receiver.memberships.length === 0) {
    fail("The chosen receiver is not an active member of that department.");
  }

  let due: Date | null = null;
  if (d.dueAt) {
    due = parseDueDate(d.dueAt);
    if (!due) fail("Due date is not valid.");
    if (d.dueAt < todayStr()) fail("Due date cannot be in the past.");
  }

  let linkedTaskId: string | null = null;
  if (d.linkedTaskId) {
    const task = await db.task.findUnique({ where: { id: d.linkedTaskId } });
    // Same reply for missing and forbidden so task IDs cannot be probed.
    if (!task || !canAccessTask(user, task)) fail("The linked task could not be found.");
    linkedTaskId = task!.id;
  }

  // Delivery handover from a lead: the sender must be able to manage that lead, the lead must be at a
  // stage that can be handed over, and the handover must be sent on behalf of Sales. All checked here
  // against stored data, never against what the form claims.
  let lead: { id: string } | null = null;
  let leadNote: string | null = null;
  if (d.leadId) {
    const l = await db.lead.findUnique({ where: { id: d.leadId } });
    // Same reply for missing and forbidden so lead IDs cannot be probed.
    if (!l || !canAccessLead(user, l)) fail("The linked lead could not be found.");
    if (!canHandOverLead(user, l!)) fail("Only the lead's owner or the Sales head can hand it over, and only once the deal is won.");
    // A feasibility check that was asked for has to be positive first (lib/feasibility.ts).
    const stop = handoverStop(await db.feasibilityCheck.findMany({ where: { leadId: l!.id }, select: { kind: true, status: true, createdAt: true } }));
    if (stop) fail(stop);
    const fromDept = await db.department.findUnique({ where: { id: d.fromDepartmentId }, select: { slug: true } });
    if (fromDept?.slug !== SALES_SLUG) fail("A handover linked to a lead must be sent on behalf of Sales.");
    const toDept = await db.department.findUnique({ where: { id: toDepartmentId }, select: { name: true } });
    lead = { id: l!.id };
    leadNote = handoverSentNote(d.title, receiver!.displayName, toDept?.name ?? "another department");
  }

  let handoverId: string;
  try {
    const h = await db.$transaction(async (tx) => {
      const created = await tx.handover.create({
        data: {
          title: d.title, context: d.context, deliverable: d.deliverable,
          fromDepartmentId: d.fromDepartmentId, toDepartmentId, senderId: user.id, receiverId,
          dueAt: due, linkedTaskId, leadId: lead?.id ?? null, clientToken: d.clientToken,
        },
      });
      if (lead && leadNote) {
        await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: user.id, type: "NOTE", summary: leadNote } });
        await tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: new Date() } });
      }
      await tx.handoverEvent.create({
        data: { handoverId: created.id, actorId: user.id, type: "created", detail: { receiverId, toDepartmentId, fromDepartmentId: d.fromDepartmentId } },
      });
      await tx.notification.create({
        data: { userId: receiverId, type: "handover.received", title: "A handover needs your response", handoverId: created.id },
      });
      await tx.auditEvent.create({
        data: { actorUserId: user.id, action: "handover.create", resourceType: "handover", resourceId: created.id, outcome: "success" },
      });
      return created;
    });
    handoverId = h.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const h = await db.handover.findUnique({ where: { clientToken: d.clientToken } });
      if (h && h.senderId === user.id) redirect(`/handovers/${h.id}`);
    }
    console.error("createHandover failed", e);
    fail("The handover could not be saved. Nothing was sent; please try again.");
  }
  revalidatePath("/");
  revalidatePath("/handovers");
  redirect(`/handovers/${handoverId!}`);
}

/** Who is told about each transition, and the (deliberately generic) text they see. */
const NOTIFY: Record<HandoverAction, { to: "sender" | "receiver"; title: string }> = {
  accept: { to: "sender", title: "Your handover was accepted" },
  request_clarification: { to: "sender", title: "Clarification was requested on your handover" },
  reject: { to: "sender", title: "Your handover was rejected" },
  respond: { to: "receiver", title: "The sender answered your clarification request" },
  complete: { to: "sender", title: "A handover you sent was completed" },
  cancel: { to: "receiver", title: "A handover sent to you was cancelled" },
};

const SUCCESS: Record<HandoverAction, string> = {
  accept: "You accepted this handover. You now own the work.",
  request_clarification: "Clarification requested. The sender has been notified.",
  reject: "Handover rejected. The sender has been notified.",
  respond: "Answer sent. The receiver has been asked to respond again.",
  complete: "Handover marked complete.",
  cancel: "Handover cancelled.",
};

/**
 * One entry point for every state change. The actor's role is derived from the stored
 * sender/receiver, the transition is validated by `decide()`, and the write is guarded on the
 * previously-read status so a concurrent or repeated request cannot produce an inconsistent state.
 */
export async function actOnHandover(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("handoverId") ?? "");
  const action = String(formData.get("action") ?? "");
  const path = returnPath(formData, `/handovers/${id}`);

  const h = await db.handover.findUnique({ where: { id } });
  // Same reply for missing and forbidden so IDs cannot be probed.
  if (!h || !canAccessHandover(user, h)) redirect("/handovers");

  const decision = decide(h, user.id, action, String(formData.get("text") ?? ""));
  if (!decision.ok) {
    if (decision.code === "ALREADY_DONE") back(path, "ok", decision.message);
    back(path, "error", decision.message);
  }
  const act = action as HandoverAction;
  const dec = decision as Extract<typeof decision, { ok: true }>;
  const notify = NOTIFY[act];
  const notifyUserId = notify.to === "sender" ? h.senderId : h.receiverId;

  // V3 slice 1.4: accepting a delivery handover (one that came from a lead) also starts the project and moves the deal to DELIVERY,
  // all in the transaction below. A handover with no lead keeps the manual "Create project" step.
  const startsDelivery = act === "accept" && !!h.leadId;
  let ownerId = h.receiverId;
  if (startsDelivery) {
    const requested = String(formData.get("projectOwnerId") ?? "").trim();
    // The posted id is never trusted: it must be an active member of the delivering (receiving) department.
    const isMember = !!requested && requested !== h.receiverId && !!(await db.user.findFirst({
      where: { id: requested, status: "ACTIVE", memberships: { some: { departmentId: h.toDepartmentId } } }, select: { id: true },
    }));
    const pick = resolveProjectOwner(h.receiverId, requested, isMember);
    if (!pick.ok) back(path, "error", pick.message);
    ownerId = (pick as Extract<typeof pick, { ok: true }>).ownerId;
    // Early, friendly refusal (a paused, lost or cancelled deal). The same rule is applied again inside the transaction.
    const lead = await db.lead.findUnique({ where: { id: h.leadId! }, select: { id: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } });
    if (lead) {
      const pre = decideHandoverAcceptance(user, { lead, handover: { id: h.id, receiverId: h.receiverId, senderId: h.senderId, status: h.status, title: h.title }, actorName: user.displayName });
      if (pre.kind === "block") back(path, "error", pre.message);
    }
  }

  let projectId: string | null = null;
  try {
    await db.$transaction(async (tx) => {
      const now = new Date();
      const res = await tx.handover.updateMany({
        where: { id: h.id, status: h.status },
        data: {
          status: dec.to,
          ...(act === "accept" || act === "request_clarification" || act === "reject" ? { respondedAt: now } : {}),
          ...(act === "respond" ? { sentAt: now } : {}),
          ...(act === "complete" ? { completedAt: now, completionSummary: dec.text } : {}),
        },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.handoverEvent.create({
        data: {
          handoverId: h.id, actorId: user.id, type: dec.event,
          detail: { from: h.status, to: dec.to, ...(dec.text ? { text: dec.text } : {}) },
        },
      });
      await tx.notification.create({
        data: { userId: notifyUserId, type: `handover.${dec.event}`, title: notify.title, handoverId: h.id },
      });
      // Keep the sales timeline in step with the delivery outcome (the lead owner may not be the sender).
      if (h.leadId && (HANDOVER_TIMELINE_EVENTS as readonly string[]).includes(dec.event)) {
        const note = handoverTimelineNote(dec.event, h.title, user.displayName, dec.text);
        if (note) {
          await tx.leadInteraction.create({ data: { leadId: h.leadId, actorId: user.id, type: "NOTE", summary: note } });
          await tx.lead.update({ where: { id: h.leadId }, data: { lastActivityAt: now } });
        }
      }
      await tx.auditEvent.create({
        data: { actorUserId: user.id, action: `handover.${dec.event}`, resourceType: "handover", resourceId: h.id, outcome: "success" },
      });
      if (startsDelivery) {
        const lead = await tx.lead.findUnique({ where: { id: h.leadId! }, select: { id: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } });
        // The lead row can be gone (SET NULL keeps the handover): then there is no deal to move, but the work still starts.
        const acc = lead
          ? decideHandoverAcceptance(user, { lead, handover: { id: h.id, receiverId: h.receiverId, senderId: h.senderId, status: h.status, title: h.title }, actorName: user.displayName })
          : ({ kind: "project_only" } as const);
        if (acc.kind === "block") throw new Error(`BLOCKED:${acc.message}`);
        const project = await createProjectFromHandover(tx, h, user, ownerId, now);
        projectId = project.id;
        if (acc.kind === "start") {
          // The sender already gets "handover accepted"; do not tell the same person twice about one click.
          const fx = acc.decision.effects;
          await applyEffects(tx, { ...fx, notifications: fx.notifications.filter((n) => n.userId !== h.senderId) }, user.id, now);
        }
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This handover changed since you opened it. Review it and try again.");
    if (e instanceof Error && e.message.startsWith("BLOCKED:")) back(path, "error", e.message.slice("BLOCKED:".length));
    // The handover already has a project (unique Project.handoverId): treat it as created and show it.
    if (startsDelivery && e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.project.findFirst({ where: { handoverId: h.id }, select: { id: true } });
      if (again) redirect(`/projects/${again.id}?ok=${encodeURIComponent("This handover already has a project.")}`);
    }
    console.error("actOnHandover failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/handovers");
  // Assigned inside the transaction callback, which TypeScript's flow analysis cannot see.
  const startedProjectId = projectId as string | null;
  if (startedProjectId) {
    revalidatePath("/projects");
    revalidatePath("/pipeline");
    if (h.leadId) revalidatePath(`/leads/${h.leadId}`);
    redirect(`/projects/${startedProjectId}?ok=${encodeURIComponent("You accepted this handover. The delivery project has started and you own it.")}`);
  }
  back(path, "ok", SUCCESS[act]);
}

/**
 * V3 slice 4.4: pass a PENDING handover to another person in the receiving department. The current receiver or a head of that department
 * may do it (rules in lib/reassign.ts). One transaction: guarded write (receiver and status as read), `receiver_changed` event naming both
 * people, a fresh acknowledgement clock, a notice to the new receiver and one to the old one (not to whoever did it), and an audit event.
 */
export async function reassignReceiver(formData: FormData) {
  const id = String(formData.get("handoverId") ?? "");
  const path = `/handovers/${id}`;
  const user = await requireUser();
  const h = await db.handover.findUnique({
    where: { id },
    select: { id: true, status: true, senderId: true, receiverId: true, fromDepartmentId: true, toDepartmentId: true, leadId: true, sender: { select: { displayName: true } }, receiver: { select: { displayName: true } } },
  });
  // Same reply for missing and forbidden-to-read.
  if (!h || !canAccessHandover(user, h)) redirect("/handovers");
  const newId = String(formData.get("receiverId") ?? "");
  const person = newId
    ? await db.user.findUnique({ where: { id: newId }, select: { id: true, displayName: true, status: true, memberships: { select: { departmentId: true } } } })
    : null;
  const dec = decideReceiverChange(user, h, person ? { id: person.id, status: person.status, departmentIds: person.memberships.map((m) => m.departmentId) } : null);
  if (!dec.ok) back(path, dec.code === "ALREADY" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.handover.updateMany({ where: { id: h.id, status: "PENDING", receiverId: h.receiverId }, data: { receiverId: ok.to, sentAt: now } });
      if (res.count !== 1) throw new Error("STALE");
      await tx.handoverEvent.create({
        data: { handoverId: h.id, actorId: user.id, type: "receiver_changed", detail: { text: receiverChangedText(h.receiver.displayName, person!.displayName), from: ok.from, to: ok.to } },
      });
      await tx.notification.create({ data: { userId: ok.to, type: "handover.received", title: "A handover needs your response", handoverId: h.id } });
      if (ok.from !== user.id) await tx.notification.create({ data: { userId: ok.from, type: "handover.reassigned", title: "A handover waiting for you was passed to someone else", handoverId: h.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "handover.reassign", resourceType: "handover", resourceId: h.id, outcome: "success", metadata: { from: ok.from, to: ok.to } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This handover changed since you opened it. Review it and try again.");
    console.error("reassignReceiver failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/handovers");
  revalidatePath(path);
  if (h.leadId) revalidatePath(`/deals/${h.leadId}`);
  // The previous receiver may no longer be allowed to open it.
  if (ok.from === user.id) redirect("/handovers?ok=" + encodeURIComponent("Handover passed on."));
  back(path, "ok", "Handover passed on. The new receiver has a full acknowledgement window.");
}

