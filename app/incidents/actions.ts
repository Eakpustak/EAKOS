"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { INCIDENT_RESOLVED_TITLE } from "@/lib/monitoring";
import { TECHNOLOGY_SLUG } from "@/lib/checklists";
import { canAssignIncident, decideIncident, validateIncident } from "@/lib/incidents";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function reportIncident(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "tech.incidents.report")) redirect("/");
  const raw = { title: g(formData, "title"), description: g(formData, "description"), severity: g(formData, "severity"), assetId: g(formData, "assetId"), clientToken: g(formData, "clientToken") };
  // The description is not echoed back: it may be long and may hold what the user should not have typed.
  const fail = (m: string): never => back("/incidents/new", "error", m, { title: raw.title, severity: raw.severity, assetId: raw.assetId, clientToken: raw.clientToken });
  if (raw.clientToken.length < 8 || raw.clientToken.length > 80) fail("Could not submit the form. Reload and try again.");
  const dup = await db.incident.findUnique({ where: { clientToken: raw.clientToken }, select: { id: true, reporterId: true } });
  if (dup) {
    if (dup.reporterId !== user.id) fail("Could not submit the form.");
    redirect(`/incidents/${dup.id}`);
  }
  const v = validateIncident(raw);
  if (!v.ok) return fail(v.error);
  if (v.assetId) {
    const a = await db.techAsset.findUnique({ where: { id: v.assetId }, select: { status: true } });
    if (!a || a.status !== "ACTIVE") fail("Choose an active asset, or leave it empty.");
  }
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const x = await tx.incident.create({ data: { title: v.title, description: v.description, severity: v.severity, assetId: v.assetId, reporterId: user.id, clientToken: raw.clientToken } });
      await tx.incidentEvent.create({ data: { incidentId: x.id, actorId: user.id, action: "report", toStatus: "OPEN" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "incident.report", resourceType: "incident", resourceId: x.id, outcome: "success", metadata: { severity: v.severity } } });
      return x.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.incident.findUnique({ where: { clientToken: raw.clientToken }, select: { id: true, reporterId: true } });
      if (again && again.reporterId === user.id) redirect(`/incidents/${again.id}`);
    }
    console.error("reportIncident failed", e);
    fail("The incident could not be saved. Nothing was recorded; please try again.");
  }
  revalidatePath("/incidents");
  redirect(`/incidents/${id!}`);
}

const SUCCESS: Record<string, string> = { start: "Investigation started.", identify: "Root cause recorded.", monitor: "Marked as fixed and being monitored.", resolve: "Incident resolved. The Technology head can now verify and close it.", close: "Incident closed.", reopen: "Incident reopened.", note: "Note added." };

/** start, identify, monitor, resolve, close, reopen and note. Roles come from stored data; status changes are status-guarded. */
export async function actOnIncident(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "incidentId");
  const action = g(formData, "action");
  const path = `/incidents/${id}`;
  const x = await db.incident.findUnique({ where: { id }, select: { id: true, status: true, assigneeId: true } });
  // Same reply for missing and forbidden so IDs cannot be probed.
  if (!x || !can(user, "tech.incidents.read")) redirect("/incidents");
  const dec = decideIncident(user, x, action, g(formData, "text"));
  if (!dec.ok) back(path, "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;

  try {
    await db.$transaction(async (tx) => {
      if (action !== "note") {
        const data: Prisma.IncidentUncheckedUpdateManyInput = { status: ok.to as "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED" | "CLOSED" };
        if (action === "identify") data.rootCause = ok.text;
        if (action === "resolve") { data.resolvedAt = new Date(); data.resolutionNote = ok.text; }
        if (action === "close") data.closedAt = new Date();
        if (action === "reopen") { data.resolvedAt = null; data.resolutionNote = null; }
        const res = await tx.incident.updateMany({ where: { id: x.id, status: x.status }, data });
        if (res.count !== 1) throw new Error("STALE");
      }
      await tx.incidentEvent.create({ data: { incidentId: x.id, actorId: user.id, action, fromStatus: x.status, toStatus: ok.to, comment: ok.text } });
      // Resolved is not closed: tell the Technology head(s) there is something to verify.
      if (action === "resolve") {
        const heads = await tx.departmentMembership.findMany({ where: { type: "HEAD", department: { slug: TECHNOLOGY_SLUG }, userId: { not: user.id }, user: { status: "ACTIVE" } }, select: { userId: true } });
        for (const h of heads) await tx.notification.create({ data: { userId: h.userId, type: "incident.resolved", title: INCIDENT_RESOLVED_TITLE, incidentId: x.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `incident.${action}`, resourceType: "incident", resourceId: x.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This incident changed since you opened it. Review it and try again.");
    console.error("actOnIncident failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/incidents");
  back(path, "ok", SUCCESS[action]);
}

/**
 * Technology head only. Deletes the incident, its history and the notifications that point at it (they cascade). For false alarms,
 * tests and duplicates; a real incident should be resolved and closed instead. The audit log keeps who deleted what.
 */
export async function deleteIncident(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "incidentId");
  if (!can(user, "tech.incidents.read")) redirect("/");
  if (!can(user, "tech.incidents.delete")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "incident.delete", resourceType: "incident", resourceId: id || null, outcome: "denied" } });
    back(`/incidents/${id}`, "error", "Only the Technology head can delete an incident.");
  }
  const x = await db.incident.findUnique({ where: { id }, select: { id: true, title: true, status: true, severity: true } });
  if (!x) back("/incidents", "ok", "That incident was already deleted.");
  try {
    await db.$transaction(async (tx) => {
      await tx.incident.delete({ where: { id: x.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "incident.delete", resourceType: "incident", resourceId: x.id, outcome: "success", metadata: { title: x.title, status: x.status, severity: x.severity } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") back("/incidents", "ok", "That incident was already deleted.");
    console.error("deleteIncident failed", e);
    back(`/incidents/${id}`, "error", "The incident could not be deleted. Nothing was changed.");
  }
  revalidatePath("/incidents");
  back("/incidents", "ok", `Deleted “${x.title}”.`);
}

/** Head only. The assignee must be an ACTIVE Technology member (looked up here), and the write is guarded on the previous assignee. */
export async function assignIncident(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "incidentId");
  const assigneeId = g(formData, "assigneeId");
  const path = `/incidents/${id}`;
  const x = await db.incident.findUnique({ where: { id }, select: { id: true, status: true, assigneeId: true } });
  if (!x || !can(user, "tech.incidents.read")) redirect("/incidents");
  if (!canAssignIncident(user, x)) back(path, "error", "Only the Technology head can assign an unresolved incident.");
  if (!assigneeId) back(path, "error", "Choose who to assign.");
  if (assigneeId === x.assigneeId) back(path, "ok", "That person is already assigned.");
  const n = await db.user.count({ where: { id: assigneeId, status: "ACTIVE", memberships: { some: { department: { slug: TECHNOLOGY_SLUG } } } } });
  if (n !== 1) back(path, "error", "Choose an active member of Technology.");
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.incident.updateMany({ where: { id: x.id, status: x.status, assigneeId: x.assigneeId }, data: { assigneeId } });
      if (res.count !== 1) throw new Error("STALE");
      await tx.incidentEvent.create({ data: { incidentId: x.id, actorId: user.id, action: "assign", fromStatus: x.status, toStatus: x.status } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "incident.assign", resourceType: "incident", resourceId: x.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This incident changed since you opened it. Review it and try again.");
    console.error("assignIncident failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/incidents");
  back(path, "ok", "Assigned.");
}
