import { Prisma } from "@prisma/client";
import { z } from "zod";
import { canDecideStep, MAX_APPROVERS, MAX_REQUEST_NOTE, MAX_REQUEST_TEXT, MAX_REQUEST_TITLE, REQUEST_TYPES, visibleRequestWhere, type RequestViewer } from "../approval-requests";
import { db } from "../db";
import { canAccessProject, isProjectOpen, type ProjectViewer } from "../projects";
import { ServiceError } from "./errors";

/** Asking for approval and deciding (lib/approval-requests.ts). Same contract as lib/services/tasks.ts. */

const schema = z.object({
  type: z.enum(REQUEST_TYPES, { errorMap: () => ({ message: "Choose what you are asking for" }) }),
  title: z.string().trim().min(3, "Say what you are asking for in a few words").max(MAX_REQUEST_TITLE, `Title is too long (max ${MAX_REQUEST_TITLE})`),
  details: z.string().trim().min(10, "Explain what you need and why, so the approver can decide").max(MAX_REQUEST_TEXT, `That is too long (max ${MAX_REQUEST_TEXT})`),
  projectId: z.string().max(60),
  approverIds: z.array(z.string().min(1).max(60)).min(1, "Choose who should approve this").max(MAX_APPROVERS, `Choose at most ${MAX_APPROVERS} approvers`),
  clientToken: z.string().min(8).max(80),
});
export type RequestInput = { type: string; title: string; details: string; projectId: string; approverIds: string[]; clientToken: string };

type Tx = Prisma.TransactionClient;
const STALE = "This request changed since you opened it. Review it and try again.";
const audit = (tx: Tx, actorUserId: string, action: string, id: string, type: string) =>
  tx.auditEvent.create({ data: { actorUserId, action, resourceType: "approval_request", resourceId: id, outcome: "success", metadata: { type } } });
/** Generic titles: a hiring or access request is nobody else's business. */
const tell = (tx: Tx, userId: string, type: string, title: string) => tx.notification.create({ data: { userId, type, title } });

async function saved<T>(name: string, body: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(body);
  } catch (e) {
    if (e instanceof ServiceError || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    console.error(`${name} failed`, e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}

export async function requestApproval(actor: ProjectViewer, input: RequestInput): Promise<{ id: string; created: boolean }> {
  const r = schema.safeParse(input);
  if (!r.success) throw new ServiceError("INVALID", r.error.issues[0].message, String(r.error.issues[0].path[0]));
  const d = r.data;
  const mine = async () => {
    const e = await db.approvalRequest.findUnique({ where: { clientToken: d.clientToken }, select: { id: true, requesterId: true } });
    if (e && e.requesterId !== actor.id) throw new ServiceError("INVALID", "The request could not be saved.");
    return e ? { id: e.id, created: false } : null;
  };
  const before = await mine();
  if (before) return before;

  if (d.approverIds.includes(actor.id)) throw new ServiceError("INVALID", "You cannot approve your own request.", "approverIds");
  if (new Set(d.approverIds).size !== d.approverIds.length) throw new ServiceError("INVALID", "Choose each approver only once.", "approverIds");
  const ok = await db.user.count({ where: { id: { in: d.approverIds }, status: "ACTIVE", memberships: { some: { type: "HEAD" } } } });
  if (ok !== d.approverIds.length) throw new ServiceError("INVALID", "Every approver must be an active department head.", "approverIds");

  let projectId: string | null = null;
  if (d.type === "SCOPE_CHANGE") {
    const p = d.projectId ? await db.project.findUnique({ where: { id: d.projectId }, include: { members: { select: { userId: true } } } }) : null;
    if (!p || !canAccessProject(actor, p) || !isProjectOpen(p.status)) throw new ServiceError("INVALID", "Choose an open project that you can open.", "projectId");
    projectId = p.id;
  }
  try {
    const made = await saved("requestApproval", async (tx) => {
      const x = await tx.approvalRequest.create({ data: { type: d.type, title: d.title, details: d.details, requesterId: actor.id, projectId, clientToken: d.clientToken } });
      await tx.approvalStep.createMany({ data: d.approverIds.map((approverId, i) => ({ requestId: x.id, requesterId: actor.id, approverId, position: i + 1, state: i === 0 ? "OPEN" : "WAITING" })) });
      await tell(tx, d.approverIds[0], "approval.requested", "A request needs your decision");
      await audit(tx, actor.id, "approval.request", x.id, d.type);
      return x;
    });
    return { id: made.id, created: true };
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    const again = await mine();
    if (again) return again;
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}

export async function decideRequest(actor: RequestViewer, requestId: string, input: { stepId: string; approve: boolean; note: string }): Promise<{ status: string }> {
  const q = await db.approvalRequest.findFirst({ where: { AND: [{ id: requestId }, visibleRequestWhere(actor)] }, include: { steps: { orderBy: { position: "asc" } } } });
  if (!q) throw new ServiceError("NOT_FOUND", "That request does not exist, or you cannot open it.");
  if (q.requesterId === actor.id) throw new ServiceError("FORBIDDEN", "You cannot approve your own request.");
  const step = q.steps.find((s) => s.id === input.stepId);
  if (!step || step.approverId !== actor.id) throw new ServiceError("FORBIDDEN", "This decision belongs to someone else.");
  if (q.status !== "PENDING" || step.state !== "OPEN") throw new ServiceError("STALE", STALE);
  if (!canDecideStep(actor, step)) throw new ServiceError("FORBIDDEN", "Only a current department head can decide requests.");
  const note = input.note.trim();
  if (note.length > MAX_REQUEST_NOTE) throw new ServiceError("INVALID", `That is too long (max ${MAX_REQUEST_NOTE})`, "note");
  if (!input.approve && note.length < 3) throw new ServiceError("INVALID", "Say why, so the person knows what to change.", "note");

  const next = input.approve ? q.steps.find((s) => s.position === step.position + 1) : undefined;
  const status = !input.approve ? "REJECTED" : next ? "PENDING" : "APPROVED";
  const now = new Date();
  await saved("decideRequest", async (tx) => {
    // The request row first, here and in withdrawRequest, so a decision and a withdrawal at the same moment wait for each other.
    const row = await tx.approvalRequest.updateMany({ where: { id: q.id, status: "PENDING" }, data: status === "PENDING" ? { status } : { status, closedAt: now } });
    const mine = await tx.approvalStep.updateMany({ where: { id: step.id, state: "OPEN" }, data: { state: input.approve ? "APPROVED" : "REJECTED", note: note || null, decidedAt: now } });
    if (row.count !== 1 || mine.count !== 1) throw new ServiceError("STALE", STALE);
    if (next) {
      await tx.approvalStep.update({ where: { id: next.id }, data: { state: "OPEN" } });
      await tell(tx, next.approverId, "approval.requested", "A request needs your decision");
    } else {
      await tx.approvalStep.updateMany({ where: { requestId: q.id, state: "WAITING" }, data: { state: "SKIPPED" } });
      await tell(tx, q.requesterId, "approval.decided", input.approve ? "Your request was approved" : "Your request was rejected");
      if (q.projectId) await tx.projectEvent.create({ data: { projectId: q.projectId, actorId: actor.id, type: input.approve ? "change_approved" : "change_rejected", note: q.title } });
    }
    await audit(tx, actor.id, input.approve ? "approval.approve" : "approval.reject", q.id, q.type);
  });
  return { status };
}

export async function withdrawRequest(actor: { id: string }, requestId: string): Promise<void> {
  const q = await db.approvalRequest.findFirst({ where: { AND: [{ id: requestId }, visibleRequestWhere(actor)] } });
  if (!q) throw new ServiceError("NOT_FOUND", "That request does not exist, or you cannot open it.");
  if (q.requesterId !== actor.id) throw new ServiceError("FORBIDDEN", "Only the person who asked can withdraw this.");
  await saved("withdrawRequest", async (tx) => {
    const r = await tx.approvalRequest.updateMany({ where: { id: q.id, status: "PENDING" }, data: { status: "CANCELLED", closedAt: new Date() } });
    if (r.count !== 1) throw new ServiceError("STALE", "This request is already closed.");
    await tx.approvalStep.updateMany({ where: { requestId: q.id, state: { in: ["OPEN", "WAITING"] } }, data: { state: "SKIPPED" } });
    await audit(tx, actor.id, "approval.withdraw", q.id, q.type);
  });
}
