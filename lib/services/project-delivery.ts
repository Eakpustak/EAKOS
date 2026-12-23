import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { canCloseRisk, deliverableSteps, DELIVERABLE_STATUSES, DELIVERY_NOTE_MAX, HEALTH_LABEL, HEALTHS, RISK_LEVELS } from "../project-delivery";
import { canAccessProject, canManageProject, isProjectOpen, OPEN_PROJECT_STATUSES, type ProjectViewer } from "../projects";
import { parseDueDate } from "../tasks";
import { ServiceError } from "./errors";

/** Project health, risks and deliverables (lib/project-delivery.ts). Same contract as lib/services/tasks.ts. */

const TITLE = z.string().trim().min(3, "Say what it is in a few words").max(200, "That is too long (max 200)");
const NOTE = z.string().trim().max(DELIVERY_NOTE_MAX, `That is too long (max ${DELIVERY_NOTE_MAX})`);
const STALE = "This changed since you opened it. Review it and try again.";

function check<S extends z.ZodTypeAny>(schema: S, input: unknown, field: string): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw new ServiceError("INVALID", r.error.issues[0].message, field);
  return r.data;
}

async function projectFor(actor: ProjectViewer, id: string, manage: boolean) {
  const p = await db.project.findUnique({ where: { id }, include: { members: { select: { userId: true } } } });
  if (!p || !canAccessProject(actor, p)) throw new ServiceError("NOT_FOUND", "That project does not exist, or you cannot open it.");
  if (manage && !canManageProject(actor, p)) throw new ServiceError("FORBIDDEN", "Only the project owner or the department head can change this project.");
  if (!isProjectOpen(p.status)) throw new ServiceError("INVALID", "This only changes while delivery is open (planning, active or on hold).");
  return p;
}

type Tx = Prisma.TransactionClient;
/** Touching the project row makes this wait for (or refuse after) a completion that happens at the same moment. */
async function stillOpen(tx: Tx, projectId: string) {
  const r = await tx.project.updateMany({ where: { id: projectId, status: { in: OPEN_PROJECT_STATUSES } }, data: { updatedAt: new Date() } });
  if (r.count !== 1) throw new ServiceError("STALE", STALE);
}
async function record(tx: Tx, actorId: string, projectId: string, type: string, note: string | null) {
  await tx.projectEvent.create({ data: { projectId, actorId, type, note } });
  await tx.auditEvent.create({ data: { actorUserId: actorId, action: `project.${type}`, resourceType: "project", resourceId: projectId, outcome: "success" } });
}
/** Generic titles: what the risk or problem is stays inside the project. */
async function tell(tx: Tx, actorId: string, projectId: string, to: string[], type: string, title: string) {
  for (const userId of new Set(to)) if (userId !== actorId) await tx.notification.create({ data: { userId, type, title, projectId } });
}

async function write<T>(name: string, body: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(body);
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ServiceError("STALE", "This was already saved.");
    console.error(`${name} failed`, e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}

export async function setProjectHealth(actor: ProjectViewer, projectId: string, input: { health: unknown; note: unknown }): Promise<void> {
  const p = await projectFor(actor, projectId, true);
  const health = z.enum(HEALTHS).safeParse(input.health);
  if (!health.success) throw new ServiceError("INVALID", "Choose how the project is going.", "health");
  const note = check(NOTE, input.note ?? "", "healthNote");
  if (health.data !== "ON_TRACK" && note.length < 3) throw new ServiceError("INVALID", "Say what is wrong and what is needed.", "healthNote");
  await write("setProjectHealth", async (tx) => {
    await stillOpen(tx, p.id);
    await tx.project.update({ where: { id: p.id }, data: { health: health.data, healthNote: note || null, healthAt: new Date() } });
    await record(tx, actor.id, p.id, "health", `${HEALTH_LABEL[health.data]}${note ? `: ${note}` : ""}`);
    if (health.data !== "ON_TRACK" && health.data !== p.health) await tell(tx, actor.id, p.id, [p.ownerId], "project.health", "A project you own needs attention");
  });
}

/** Anyone on the project may raise a risk; its owner is the project owner or a member. */
export async function raiseRisk(actor: ProjectViewer, projectId: string, input: { title: unknown; plan: unknown; level: unknown; ownerId: string; clientToken: string }): Promise<void> {
  const p = await projectFor(actor, projectId, false);
  const title = check(TITLE, input.title, "riskTitle"), plan = check(NOTE, input.plan ?? "", "riskPlan");
  const level = z.enum(RISK_LEVELS).safeParse(input.level);
  if (!level.success) throw new ServiceError("INVALID", "Choose how serious it is.", "riskLevel");
  const clientToken = check(z.string().min(8).max(80), input.clientToken, "clientToken");
  const ownerId = input.ownerId || p.ownerId;
  const eligible = ownerId === p.ownerId || p.members.some((m) => m.userId === ownerId);
  if (!eligible || !(await db.user.findFirst({ where: { id: ownerId, status: "ACTIVE" }, select: { id: true } }))) throw new ServiceError("INVALID", "The risk's owner must be the project owner or a member.", "riskOwner");
  await write("raiseRisk", async (tx) => {
    await stillOpen(tx, p.id);
    await tx.projectRisk.create({ data: { projectId: p.id, title, plan: plan || null, level: level.data, ownerId, raisedById: actor.id, clientToken } });
    await record(tx, actor.id, p.id, "risk_raised", title);
    await tell(tx, actor.id, p.id, [p.ownerId, ownerId], "project.risk", "A risk was raised on a project");
  });
}

export async function closeRisk(actor: ProjectViewer, projectId: string, riskId: string, input: { outcome: unknown }): Promise<void> {
  const p = await projectFor(actor, projectId, false);
  const r = await db.projectRisk.findFirst({ where: { id: riskId, projectId: p.id } });
  if (!r) throw new ServiceError("STALE", STALE);
  if (!canCloseRisk(actor, p, r)) throw new ServiceError("FORBIDDEN", "Only the risk's owner or whoever manages the project can close it.");
  const outcome = check(NOTE.min(3, "Say how it ended"), input.outcome ?? "", "outcome");
  await write("closeRisk", async (tx) => {
    const done = await tx.projectRisk.updateMany({ where: { id: r.id, closedAt: null }, data: { closedAt: new Date(), outcome } });
    if (done.count !== 1) throw new ServiceError("STALE", "This risk is already closed.");
    await record(tx, actor.id, p.id, "risk_closed", `${r.title}: ${outcome}`);
  });
}

export async function addDeliverable(actor: ProjectViewer, projectId: string, input: { title: unknown; dueAt: string; clientToken: string }): Promise<void> {
  const p = await projectFor(actor, projectId, true);
  const title = check(TITLE, input.title, "deliverableTitle"), clientToken = check(z.string().min(8).max(80), input.clientToken, "clientToken");
  const dueAt = input.dueAt ? parseDueDate(input.dueAt) : null;
  if (input.dueAt && !dueAt) throw new ServiceError("INVALID", "The date is not valid.", "deliverableDue");
  await write("addDeliverable", async (tx) => {
    await stillOpen(tx, p.id);
    await tx.deliverable.create({ data: { projectId: p.id, title, dueAt, clientToken } });
    await record(tx, actor.id, p.id, "deliverable_added", title);
  });
}

/** `from` is the status the person had on screen, so two people cannot both move it. */
export async function moveDeliverable(actor: ProjectViewer, projectId: string, deliverableId: string, input: { from: unknown; to: unknown; note: unknown }): Promise<void> {
  const p = await projectFor(actor, projectId, true);
  const d = await db.deliverable.findFirst({ where: { id: deliverableId, projectId: p.id } });
  if (!d || d.status !== check(z.enum(DELIVERABLE_STATUSES), input.from, "from")) throw new ServiceError("STALE", STALE);
  const step = deliverableSteps(d.status).find((s) => s.to === input.to);
  if (!step) throw new ServiceError("INVALID", "That step is not possible from here.");
  const note = check(NOTE, input.note ?? "", "note");
  if (step.required && note.length < 3) throw new ServiceError("INVALID", `Fill in: ${step.ask.charAt(0).toLowerCase()}${step.ask.slice(1)}.`, "note");
  const now = new Date();
  await write("moveDeliverable", async (tx) => {
    await stillOpen(tx, p.id);
    const r = await tx.deliverable.updateMany({
      where: { id: d.id, status: d.status },
      data: { status: step.to, note: note || null, deliveredAt: step.to === "DELIVERED" ? now : step.to === "ACCEPTED" ? d.deliveredAt : null, acceptedAt: step.to === "ACCEPTED" ? now : null },
    });
    if (r.count !== 1) throw new ServiceError("STALE", STALE);
    await record(tx, actor.id, p.id, step.event, note ? `${d.title}: ${note}` : d.title);
    if (step.to === "ACCEPTED") await tell(tx, actor.id, p.id, [p.ownerId], "project.deliverable", "A deliverable was accepted on a project you own");
  });
}
