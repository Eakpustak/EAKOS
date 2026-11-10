"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { visibleProjectWhere } from "@/lib/projects";
import { isPulseContributor } from "@/lib/pulse-server";
import { canEditPulse, canWritePulse, decidePulseAction, isPulseAdmin, validatePulse, zonedInstant } from "@/lib/pulse";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`${path}?${params.toString()}`);
}

const g = (f: FormData, k: string) => String(f.get(k) ?? "");

const APP_TZ = process.env.APP_TZ || "Asia/Kolkata";
/** Date and time typed in the company timezone (the same one the rest of the app uses) as an instant. */
function scheduleInstant(date: string, time: string): Date | null {
  return zonedInstant(date, time, APP_TZ);
}

// ---- create / edit -----------------------------------------------------------------------------------------

/**
 * One action for "new" and "edit". intent: draft (save), submit (contributor: send for review), publish / schedule (Administrator only).
 * Links to a project or client are only accepted for a project the writer can open or a client the writer can read.
 */
export async function savePulse(formData: FormData) {
  const user = await requireUser();
  const contributor = await isPulseContributor(user.id);
  if (!canWritePulse(user, contributor)) redirect("/pulse");
  const admin = isPulseAdmin(user);
  const id = g(formData, "id");
  const intent = g(formData, "intent") || "draft";
  const formPath = id ? `/pulse/${id}` : "/pulse/new";
  const keep: Record<string, string> = {};
  for (const k of ["title", "summary", "category", "eventAt", "eventTime", "linkUrl", "linkLabel", "projectId", "clientId", "departmentId", "scheduleDate", "scheduleTime"]) keep[k] = g(formData, k);
  if (!id) keep.clientToken = g(formData, "clientToken");

  const parsed = validatePulse({
    title: g(formData, "title"), summary: g(formData, "summary"), category: g(formData, "category"), eventAt: g(formData, "eventAt"),
    eventTime: g(formData, "eventTime"), linkUrl: g(formData, "linkUrl"), linkLabel: g(formData, "linkLabel"),
    projectId: g(formData, "projectId"), clientId: g(formData, "clientId"), departmentId: g(formData, "departmentId"),
  });
  if (!parsed.ok) back(formPath, "error", parsed.message, keep);
  const v = (parsed as Extract<typeof parsed, { ok: true }>).value;

  // The related project, client and department must exist AND be ones this person may reference. A posted id is never trusted.
  if (v.projectId) {
    const ok = await db.project.findFirst({ where: { AND: [{ id: v.projectId }, visibleProjectWhere(user)] }, select: { id: true } });
    if (!ok) back(formPath, "error", "Choose a project you can open.", keep);
  }
  if (v.clientId) {
    if (!can(user, "finance.records.read") || !(await db.client.findUnique({ where: { id: v.clientId }, select: { id: true } }))) back(formPath, "error", "Choose a client from the list.", keep);
  }
  if (v.departmentId && !(await db.department.findUnique({ where: { id: v.departmentId }, select: { id: true } }))) back(formPath, "error", "Choose a department from the list.", keep);

  const now = new Date();
  let publishAt: Date | null = null;
  if (intent === "schedule") {
    publishAt = scheduleInstant(g(formData, "scheduleDate"), g(formData, "scheduleTime") || "09:00");
    if (!publishAt) back(formPath, "error", "Choose the date and time to publish.", keep);
  }
  if ((intent === "publish" || intent === "schedule") && !admin) back(formPath, "error", "Only the Administrator can publish or schedule company updates.", keep);
  if (!["draft", "submit", "publish", "schedule"].includes(intent)) back(formPath, "error", "That action is not valid.", keep);

  const data = {
    title: v.title, summary: v.summary, category: v.category, eventAt: v.eventAt, eventTime: v.eventTime,
    linkUrl: v.linkUrl, linkLabel: v.linkLabel, projectId: v.projectId, clientId: v.clientId, departmentId: v.departmentId,
  };
  const target = intent === "publish" ? "PUBLISHED" : intent === "schedule" ? "SCHEDULED" : intent === "submit" ? "IN_REVIEW" : null;

  let pulseId = id;
  try {
    if (!id) {
      const token = g(formData, "clientToken");
      if (token.length < 8 || token.length > 80) back(formPath, "error", "The form expired. Reload the page and try again.", keep);
      const dup = await db.pulseUpdate.findUnique({ where: { clientToken: token } });
      if (dup) { if (dup.authorId !== user.id) back(formPath, "error", "Could not save.", keep); redirect("/pulse/manage"); }
      // A contributor can only start a draft or submit it; the Administrator may go straight to any state.
      const status = target ?? "DRAFT";
      const row = await db.pulseUpdate.create({
        data: {
          ...data, authorId: user.id, status, clientToken: token,
          publishAt: status === "SCHEDULED" ? publishAt : null,
          publishedAt: status === "PUBLISHED" ? now : null, publishedById: status === "PUBLISHED" ? user.id : null,
        },
      });
      pulseId = row.id;
      await db.auditEvent.create({ data: { actorUserId: user.id, action: "pulse.create", resourceType: "pulse", resourceId: row.id, outcome: "success", metadata: { status } } });
    } else {
      const row = await db.pulseUpdate.findUnique({ where: { id } });
      if (!row || !canEditPulse(user, contributor, row)) back("/pulse/manage", "error", "That update could not be found, or you cannot edit it.");
      const status = target ?? (admin ? row!.status : "DRAFT");
      const res = await db.pulseUpdate.updateMany({
        // Guarded on the status that was read: a stale form never overwrites someone else's publish.
        where: { id, status: row!.status },
        data: {
          ...data, status,
          publishAt: status === "SCHEDULED" ? publishAt ?? row!.publishAt : null,
          ...(status === "PUBLISHED" && row!.status !== "PUBLISHED" ? { publishedAt: now, publishedById: user.id } : {}),
        },
      });
      if (res.count !== 1) back(formPath, "error", "This update changed since you opened it. Reload it and try again.", keep);
      await db.auditEvent.create({ data: { actorUserId: user.id, action: "pulse.update", resourceType: "pulse", resourceId: id, outcome: "success", metadata: { from: row!.status, to: status } } });
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") redirect("/pulse/manage");
    console.error("savePulse failed", e);
    back(formPath, "error", "The update could not be saved. Nothing was changed.", keep);
  }
  revalidatePath("/pulse"); revalidatePath("/pulse/manage"); revalidatePath("/");
  back("/pulse/manage", "ok",
    intent === "publish" ? "Published. Everyone can see it now." : intent === "schedule" ? "Scheduled." : intent === "submit" ? "Sent to the Administrator for review." : "Saved.");
}

// ---- state changes -----------------------------------------------------------------------------------------

export async function actOnPulse(formData: FormData) {
  const user = await requireUser();
  const contributor = await isPulseContributor(user.id);
  if (!canWritePulse(user, contributor)) redirect("/pulse");
  const id = g(formData, "id");
  const action = g(formData, "action");
  const row = await db.pulseUpdate.findUnique({ where: { id } });
  // Same reply for missing and not-yours so ids cannot be probed.
  if (!row || (!isPulseAdmin(user) && row.authorId !== user.id)) back("/pulse/manage", "error", "That update could not be found.");
  const publishAt = action === "schedule" ? scheduleInstant(g(formData, "scheduleDate"), g(formData, "scheduleTime") || "09:00") : null;
  const dec = decidePulseAction(user, contributor, row!, action, publishAt);
  if (!dec.ok) back("/pulse/manage", "error", dec.message);
  const to = (dec as Extract<typeof dec, { ok: true }>).to;
  try {
    const res = await db.pulseUpdate.updateMany({
      where: { id, status: row!.status },
      data: {
        status: to,
        publishAt: to === "SCHEDULED" ? publishAt : to === "PUBLISHED" ? row!.publishAt : null,
        ...(to === "PUBLISHED" ? { publishedAt: new Date(), publishedById: user.id } : to === "DRAFT" || to === "IN_REVIEW" ? { publishedAt: null, publishedById: null } : {}),
      },
    });
    if (res.count !== 1) back("/pulse/manage", "error", "This update changed since you opened it. Review it and try again.");
    await db.auditEvent.create({ data: { actorUserId: user.id, action: `pulse.${action}`, resourceType: "pulse", resourceId: id, outcome: "success", metadata: { from: row!.status, to } } });
  } catch (e) {
    console.error("actOnPulse failed", e);
    back("/pulse/manage", "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/pulse"); revalidatePath("/pulse/manage"); revalidatePath("/");
  back("/pulse/manage", "ok", { submit: "Sent for review.", withdraw: "Moved back to drafts.", publish: "Published. Everyone can see it now.", schedule: "Scheduled.", unpublish: "Taken down. It is a draft again.", archive: "Archived.", restore: "Restored as a draft." }[action] ?? "Done.");
}

// ---- contributors (Administrator only) ------------------------------------------------------------------------

export async function addContributor(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "admin.pulse.manage")) redirect("/pulse");
  const userId = g(formData, "userId");
  const person = userId ? await db.user.findFirst({ where: { id: userId, status: "ACTIVE" }, select: { id: true, displayName: true } }) : null;
  if (!person) back("/pulse/manage", "error", "Choose an active person.");
  try {
    await db.$transaction(async (tx) => {
      await tx.pulseContributor.create({ data: { userId: person!.id, addedById: user.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "pulse.contributor_add", resourceType: "user", resourceId: person!.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("/pulse/manage", "ok", `${person!.displayName} is already a contributor.`);
    console.error("addContributor failed", e);
    back("/pulse/manage", "error", "The contributor could not be added.");
  }
  revalidatePath("/pulse/manage");
  back("/pulse/manage", "ok", `${person!.displayName} can now draft company updates. They cannot publish.`);
}

export async function removeContributor(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "admin.pulse.manage")) redirect("/pulse");
  const userId = g(formData, "userId");
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.pulseContributor.deleteMany({ where: { userId } });
      if (res.count === 1) await tx.auditEvent.create({ data: { actorUserId: user.id, action: "pulse.contributor_remove", resourceType: "user", resourceId: userId, outcome: "success" } });
    });
  } catch (e) {
    console.error("removeContributor failed", e);
    back("/pulse/manage", "error", "That could not be saved.");
  }
  revalidatePath("/pulse/manage");
  back("/pulse/manage", "ok", "Contributor removed. Their drafts stay for the Administrator.");
}

