import { Prisma, type Task } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { verifyAssignment, verifyReassignment } from "../assignment-server";
import { parseBlockerReason } from "../blockers";
import { extractHandles, resolveHandles } from "../mentions";
import { ackNotifyIds, ackOnAssign, ackPendingWhere, canAcknowledge } from "../task-ack";
import { canAccessTask, dueStr, parseDueDate, PRIORITIES, STATUSES, STATUS_LABEL, type SessionUser } from "../tasks";
import { ServiceError } from "./errors";
import { notifyAboutTask } from "./notifications";

/**
 * Task operations, shared by the web actions and (later) Discord. Every function takes the acting person, freshly read from the
 * database, checks what they may do, validates its own input and writes the change, its history, the notifications and the audit row
 * in one transaction. Nothing here knows about forms, pages, redirects or Discord: refusals are thrown as ServiceError.
 */

const TITLE = z.string().trim().min(1, "Title is required").max(200, "Title is too long (max 200)");
const DESCRIPTION = z.string().trim().max(5000, "Description is too long (max 5000)").optional();
const STALE = "This task was changed by someone else. Review it and try again.";

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const field = r.error.issues[0].path[0];
  throw new ServiceError("INVALID", r.error.issues[0].message, typeof field === "string" ? field : null);
}

/** Runs the write. A refusal thrown inside passes through; anything else is logged and becomes `message`. */
async function write<T>(name: string, message: string, body: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(body);
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    console.error(`${name} failed`, e);
    throw new ServiceError("FAILED", message);
  }
}

/** The task, if this person may open it. */
export async function getTaskFor(actor: SessionUser, taskId: string): Promise<Task> {
  const task = await db.task.findUnique({ where: { id: taskId } });
  if (!task || !canAccessTask(actor, task)) throw new ServiceError("NOT_FOUND", "That task does not exist, or you cannot open it.");
  return task;
}

const createSchema = z.object({
  title: TITLE,
  description: DESCRIPTION,
  assigneeId: z.string().min(1, "Choose an owner"),
  departmentId: z.string().optional(),
  priority: z.enum(PRIORITIES),
  dueAt: z.string().optional(),
  clientToken: z.string().min(8).max(80),
});
export type CreateTaskInput = { title: string; description?: string; assigneeId: string; departmentId?: string; priority: string; dueAt?: string; clientToken: string };

/** `clientToken` identifies one submission: sending it again returns the first task (`created: false`) and never makes a second. */
export async function createTask(actor: SessionUser, input: CreateTaskInput): Promise<{ taskId: string; created: boolean }> {
  const d = parse(createSchema, input);

  const existing = await db.task.findUnique({ where: { clientToken: d.clientToken } });
  if (existing) {
    if (existing.creatorId !== actor.id) throw new ServiceError("INVALID", "Could not create the task.");
    return { taskId: existing.id, created: false };
  }

  const due = d.dueAt ? parseDueDate(d.dueAt) : null;
  if (d.dueAt && !due) throw new ServiceError("INVALID", "Due date is not valid.", "dueAt");

  // The department decides who may own the task (Department -> head -> that department's employees). Checked here, not only in the form.
  const check = await verifyAssignment(actor, d.departmentId ?? null, d.assigneeId);
  if (!check.ok) throw new ServiceError("FORBIDDEN", check.message, "assigneeId");
  const assignee = check.assignee!;

  try {
    const task = await db.$transaction(async (tx) => {
      const t = await tx.task.create({
        data: {
          title: d.title, description: d.description || null, priority: d.priority, dueAt: due,
          creatorId: actor.id, assigneeId: assignee.id, departmentId: d.departmentId ?? null,
          clientToken: d.clientToken, ...ackOnAssign(actor.id, assignee.id),
        },
      });
      await tx.taskEvent.create({ data: { taskId: t.id, actorId: actor.id, type: "created", detail: { assigneeId: t.assigneeId } } });
      await notifyAboutTask(tx, { taskId: t.id, actorId: actor.id, to: [t.assigneeId], type: "task.assigned", title: "A task was assigned to you" });
      await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.create", resourceType: "task", resourceId: t.id, outcome: "success" } });
      return t;
    });
    return { taskId: task.id, created: true };
  } catch (e) {
    // Two identical submissions at once: the unique key let one through; hand back that one.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const t = await db.task.findUnique({ where: { clientToken: d.clientToken } });
      if (t && t.creatorId === actor.id) return { taskId: t.id, created: false };
    }
    console.error("createTask failed", e);
    throw new ServiceError("FAILED", "The task could not be saved. Nothing was created; please try again.");
  }
}

/** `reason` is needed only when blocking (V3 slice 4.3). It is kept on the status event, never in a notification. */
export async function changeTaskStatus(actor: SessionUser, taskId: string, input: { status: unknown; reason?: unknown }): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  const status = z.enum(STATUSES).safeParse(input.status);
  if (!status.success) throw new ServiceError("INVALID", "Choose a valid status.", "status");
  if (status.data === task.status) return { changed: false };
  let reason: string | null = null;
  if (status.data === "BLOCKED") {
    const r = parseBlockerReason(input.reason);
    if (!r.ok) throw new ServiceError("INVALID", `A blocked task needs a reason. ${r.message}`, "reason");
    reason = r.reason;
  }
  // The owner changing the status has clearly seen the task, so it counts as confirming it.
  const seen = canAcknowledge(actor.id, task);
  await write("changeTaskStatus", "The status could not be saved. Nothing was changed.", async (tx) => {
    // Optimistic guard: refuses if someone else changed the status since it was read.
    const res = await tx.task.updateMany({
      where: { id: task.id, status: task.status },
      data: { status: status.data, completedAt: status.data === "DONE" ? new Date() : null, ...(seen ? { acknowledgedAt: new Date() } : {}) },
    });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "status", detail: reason ? { from: task.status, to: status.data, reason } : { from: task.status, to: status.data } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.creatorId, task.assigneeId], type: "task.status", title: `Task marked ${STATUS_LABEL[status.data].toLowerCase()}` });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.status", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

/** The owner confirms they have seen a task someone gave them (lib/task-ack.ts). Confirming twice changes nothing. */
export async function acknowledgeTask(actor: SessionUser, taskId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (task.assigneeId !== actor.id) throw new ServiceError("FORBIDDEN", "Only the owner of this task can confirm it.");
  if (!canAcknowledge(actor.id, task)) return { changed: false };
  await write("acknowledgeTask", "That could not be saved. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({ where: { id: task.id, assigneeId: actor.id, ...ackPendingWhere }, data: { acknowledgedAt: new Date() } });
    if (res.count !== 1) throw new ServiceError("STALE", "This task changed since you opened it. Review it and try again.");
    const last = await tx.taskEvent.findFirst({ where: { taskId: task.id, type: "reassigned" }, orderBy: { createdAt: "desc" }, select: { actorId: true } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "acknowledged" } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: ackNotifyIds(actor.id, task.creatorId, last?.actorId ?? null), type: "task.acknowledged", title: "A task you assigned was confirmed" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.acknowledge", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

/** Only the creator or the head of the task's department may reassign, and only to someone in that department. */
export async function reassignTask(actor: SessionUser, taskId: string, assigneeId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (!assigneeId) throw new ServiceError("INVALID", "Choose a new owner.", "assigneeId");
  if (assigneeId === task.assigneeId) return { changed: false };
  const check = await verifyReassignment(actor, task, assigneeId);
  if (!check.ok) throw new ServiceError("FORBIDDEN", check.message, "assigneeId");
  await write("reassignTask", "The owner could not be changed. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({ where: { id: task.id, assigneeId: task.assigneeId }, data: { assigneeId, ...ackOnAssign(actor.id, assigneeId) } });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "reassigned", detail: { from: task.assigneeId, to: assigneeId } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [assigneeId], type: "task.assigned", title: "A task was assigned to you" });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.reassigned", title: "A task was reassigned away from you" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.reassign", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

const editSchema = z.object({ title: TITLE, description: DESCRIPTION, dueAt: z.string().optional() });

/** Only the creator may edit title, description or due date (RULES: owner/head/assignee don't author the task). */
export async function editTask(actor: SessionUser, taskId: string, input: { title: string; description?: string; dueAt?: string }): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (task.creatorId !== actor.id) throw new ServiceError("FORBIDDEN", "Only the person who filed this task can edit it.");
  const d = parse(editSchema, input);
  const due = d.dueAt ? parseDueDate(d.dueAt) : null;
  if (d.dueAt && !due) throw new ServiceError("INVALID", "Due date is not valid.", "dueAt");
  if (d.title === task.title && (d.description || null) === task.description && dueStr(due) === dueStr(task.dueAt)) return { changed: false };
  await write("editTask", "The task could not be saved. Nothing was changed.", async (tx) => {
    await tx.task.update({ where: { id: task.id }, data: { title: d.title, description: d.description || null, dueAt: due } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "edited" } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.edited", title: "A task you own was edited" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.edit", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

const COMMENT = z.string().trim().min(1, "Write a comment first").max(4000, "Comment is too long (max 4000)");

export async function commentOnTask(actor: SessionUser, taskId: string, text: unknown): Promise<void> {
  const task = await getTaskFor(actor, taskId);
  const body = parse(COMMENT, text ?? "");
  // @mentions (lib/mentions.ts): only colleagues who can already open this task are told; anyone else is silently ignored.
  const handles = extractHandles(body);
  const mentioned = new Set<string>();
  if (handles.length) {
    const people = await db.user.findMany({
      where: { status: "ACTIVE", OR: handles.map((h) => ({ email: { startsWith: `${h}@`, mode: "insensitive" as const } })) },
      select: { id: true, email: true, systemRole: true, memberships: { select: { departmentId: true, type: true, isPrimary: true, department: { select: { slug: true } } } } },
    });
    const ids = new Set(resolveHandles(handles, people).values());
    for (const p of people) if (ids.has(p.id) && p.id !== actor.id && canAccessTask(p as unknown as SessionUser, task)) mentioned.add(p.id);
  }
  await write("commentOnTask", "Your comment could not be saved. Please try again.", async (tx) => {
    await tx.taskComment.create({ data: { taskId: task.id, authorId: actor.id, body } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "comment" } });
    // Someone who is mentioned gets the mention, not a second line about the same comment.
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.creatorId, task.assigneeId].filter((id) => !mentioned.has(id)), type: "task.comment", title: "New comment on a task" });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: mentioned, type: "task.mention", title: "You were mentioned in a task comment" });
  });
}
