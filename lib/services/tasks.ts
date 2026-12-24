import { Prisma, type Task } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { verifyAssignment, verifyReassignment } from "../assignment-server";
import { parseBlockerReason } from "../blockers";
import { extractHandles, resolveHandles } from "../mentions";
import { ackNotifyIds, ackOnAssign, ackPendingWhere, canAcknowledge } from "../task-ack";
import { canDecideReview, canSendForReview, canSetReviewer, mayBeReviewer, REVIEW_NOTE_MAX, REVIEW_NOTE_MIN } from "../task-review";
import { isTaskHelper } from "../task-helpers";
import { canSplitTask, MAX_SUBTASKS, openSubtasksMessage } from "../task-links";
import { canAccessTask, dueStr, isOpenTask, OPEN_STATUSES, parseDueDate, PRIORITIES, STATUSES, STATUS_LABEL, type SessionUser } from "../tasks";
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

/** For the few things a helper may do too (lib/task-helpers.ts). Everything else uses `getTaskFor`. */
async function getTaskForHelp(actor: SessionUser, taskId: string) {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { helpers: { select: { userId: true } } } });
  if (!task || !(canAccessTask(actor, task) || isTaskHelper(actor, task))) throw new ServiceError("NOT_FOUND", "That task does not exist, or you cannot open it.");
  return task;
}

export type NewTask = {
  title: string; description?: string | null; priority: Task["priority"]; startAt?: Date | null; dueAt: Date | null; assigneeId: string; departmentId: string | null;
  clientToken?: string; leadId?: string; projectId?: string; maintenance?: boolean; scheduleId?: string; parentId?: string;
};

/** A task ends only after its smaller tasks. Called once the task's own row is locked, so one added a moment ago is not missed. */
async function partsFinished(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  const open = await tx.task.count({ where: { parentId: taskId, status: { in: [...OPEN_STATUSES] } } });
  if (open > 0) throw new ServiceError("INVALID", openSubtasksMessage(open));
}
/** Locks the larger task and refuses if it has ended: nothing opens again inside a finished task. */
async function parentStillOpen(tx: Prisma.TransactionClient, parentId: string): Promise<void> {
  const r = await tx.task.updateMany({ where: { id: parentId, status: { in: [...OPEN_STATUSES] } }, data: { updatedAt: new Date() } });
  if (r.count !== 1) throw new ServiceError("INVALID", "The larger task this belongs to is closed. Reopen that one first.");
}
/** Tells the owners of open tasks that waited for this one, when nothing else holds them up. The title names no task. */
async function tellWaiting(tx: Prisma.TransactionClient, actorId: string, taskId: string): Promise<void> {
  const ready = await tx.task.findMany({
    where: { status: { in: [...OPEN_STATUSES] }, waitsFor: { some: { dependsOnId: taskId }, none: { dependsOn: { status: { in: [...OPEN_STATUSES] } } } } },
    select: { id: true, assigneeId: true },
  });
  for (const t of ready) await notifyAboutTask(tx, { taskId: t.id, actorId, to: [t.assigneeId], type: "task.ready", title: "Everything a task of yours waited for is finished" });
}

/**
 * The one place a task row is made: the task, its first history line and the message to its owner. The caller has already decided that this
 * person may give this work to that owner (`createTask` here; the lead, project and recurring-task modules by their own rules) and writes its own audit row.
 */
export async function insertTask(tx: Prisma.TransactionClient, creatorId: string, t: NewTask): Promise<Task> {
  const task = await tx.task.create({ data: { ...t, creatorId, ...ackOnAssign(creatorId, t.assigneeId) } });
  const from = { leadId: t.leadId, projectId: t.projectId, scheduleId: t.scheduleId };
  await tx.taskEvent.create({ data: { taskId: task.id, actorId: creatorId, type: "created", detail: { assigneeId: task.assigneeId, ...Object.fromEntries(Object.entries(from).filter(([, v]) => v)) } } });
  await notifyAboutTask(tx, { taskId: task.id, actorId: creatorId, to: [task.assigneeId], type: "task.assigned", title: "A task was assigned to you" });
  return task;
}

const createSchema = z.object({
  title: TITLE,
  description: DESCRIPTION,
  assigneeId: z.string().min(1, "Choose an owner"),
  departmentId: z.string().optional(),
  priority: z.enum(PRIORITIES),
  startAt: z.string().optional(),
  dueAt: z.string().optional(),
  parentId: z.string().max(60).optional(),
  clientToken: z.string().min(8).max(80),
});
export type CreateTaskInput = { parentId?: string; title: string; description?: string; assigneeId: string; departmentId?: string; priority: string; startAt?: string; dueAt?: string; clientToken: string };

/** Both optional; when both are given, work cannot begin after it is due. */
function planned(startAt: string | undefined, dueAt: string | undefined): { start: Date | null; due: Date | null } {
  const start = startAt ? parseDueDate(startAt) : null, due = dueAt ? parseDueDate(dueAt) : null;
  if (startAt && !start) throw new ServiceError("INVALID", "Start date is not valid.", "startAt");
  if (dueAt && !due) throw new ServiceError("INVALID", "Due date is not valid.", "dueAt");
  if (start && due && start > due) throw new ServiceError("INVALID", "The start date is after the due date.", "startAt");
  return { start, due };
}

/** `clientToken` identifies one submission: sending it again returns the first task (`created: false`) and never makes a second. */
export async function createTask(actor: SessionUser, input: CreateTaskInput): Promise<{ taskId: string; created: boolean }> {
  const d = parse(createSchema, input);

  const existing = await db.task.findUnique({ where: { clientToken: d.clientToken } });
  if (existing) {
    if (existing.creatorId !== actor.id) throw new ServiceError("INVALID", "Could not create the task.");
    return { taskId: existing.id, created: false };
  }

  const { start, due } = planned(d.startAt, d.dueAt);

  // The department decides who may own the task (Department -> head -> that department's employees). Checked here, not only in the form.
  const check = await verifyAssignment(actor, d.departmentId ?? null, d.assigneeId);
  if (!check.ok) throw new ServiceError("FORBIDDEN", check.message, "assigneeId");
  const assignee = check.assignee!;
  const parent = d.parentId ? await getTaskFor(actor, d.parentId) : null;
  if (parent && !canSplitTask(parent)) throw new ServiceError("INVALID", parent.parentId ? "A smaller task cannot be split again." : "The larger task is closed.");

  try {
    const task = await db.$transaction(async (tx) => {
      if (parent) {
        await parentStillOpen(tx, parent.id);
        if ((await tx.task.count({ where: { parentId: parent.id } })) >= MAX_SUBTASKS) throw new ServiceError("INVALID", `A task can have at most ${MAX_SUBTASKS} smaller tasks.`);
      }
      const t = await insertTask(tx, actor.id, {
        title: d.title, description: d.description || null, priority: d.priority, startAt: start, dueAt: due,
        assigneeId: assignee.id, departmentId: d.departmentId ?? null, clientToken: d.clientToken, ...(parent ? { parentId: parent.id } : {}),
      });
      await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.create", resourceType: "task", resourceId: t.id, outcome: "success" } });
      return t;
    });
    return { taskId: task.id, created: true };
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    // Two identical submissions at once: the unique key let one through; hand back that one.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const t = await db.task.findUnique({ where: { clientToken: d.clientToken } });
      if (t && t.creatorId === actor.id) return { taskId: t.id, created: false };
    }
    console.error("createTask failed", e);
    throw new ServiceError("FAILED", "The task could not be saved. Nothing was created; please try again.");
  }
}

/** `reason` is needed when blocking (V3 slice 4.3) or cancelling. It is kept on the status event, never in a notification. */
export async function changeTaskStatus(actor: SessionUser, taskId: string, input: { status: unknown; reason?: unknown }): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  const status = z.enum(STATUSES).safeParse(input.status);
  if (!status.success) throw new ServiceError("INVALID", "Choose a valid status.", "status");
  if (status.data === task.status) return { changed: false };
  if (status.data === "IN_REVIEW") throw new ServiceError("INVALID", "Use Send for review, so the reviewer knows what to look at.", "status");
  if (status.data === "DONE" && task.reviewerId) throw new ServiceError("FORBIDDEN", "This task has a reviewer. Send it for review; it is done when they approve it.", "status");
  let reason: string | null = null;
  if (status.data === "BLOCKED") {
    const r = parseBlockerReason(input.reason);
    if (!r.ok) throw new ServiceError("INVALID", `A blocked task needs a reason. ${r.message}`, "reason");
    reason = r.reason;
  }
  if (status.data === "CANCELLED") {
    const r = parseBlockerReason(input.reason);
    if (!r.ok) throw new ServiceError("INVALID", "A cancelled task needs a reason of 3 to 500 characters.", "reason");
    reason = r.reason;
  }
  // The owner changing the status has clearly seen the task, so it counts as confirming it.
  const seen = canAcknowledge(actor.id, task);
  await write("changeTaskStatus", "The status could not be saved. Nothing was changed.", async (tx) => {
    // Optimistic guard: refuses if someone else changed the status since it was read.
    const res = await tx.task.updateMany({
      where: { id: task.id, status: task.status, reviewerId: task.reviewerId },
      data: { status: status.data, completedAt: status.data === "DONE" ? new Date() : null, ...(seen ? { acknowledgedAt: new Date() } : {}) },
    });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    if (!isOpenTask(status.data)) await partsFinished(tx, task.id);
    else if (task.parentId && !isOpenTask(task.status)) await parentStillOpen(tx, task.parentId);
    if (!isOpenTask(status.data)) await tellWaiting(tx, actor.id, task.id);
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
  if (assigneeId === task.reviewerId) throw new ServiceError("INVALID", "That person reviews this task. Choose another reviewer first.", "assigneeId");
  // Someone else's work must not be approved as the new owner's, nor by the person who did it: the review starts again.
  const inReview = task.status === "IN_REVIEW";
  await write("reassignTask", "The owner could not be changed. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({ where: { id: task.id, assigneeId: task.assigneeId, status: task.status }, data: { assigneeId, ...ackOnAssign(actor.id, assigneeId), ...(inReview ? { status: "IN_PROGRESS" as const } : {}) } });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    // The new owner no longer helps: otherwise they would keep access after the task moves on.
    await tx.taskHelper.deleteMany({ where: { taskId: task.id, userId: assigneeId } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "reassigned", detail: { from: task.assigneeId, to: assigneeId } } });
    if (inReview) await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "status", detail: { from: "IN_REVIEW", to: "IN_PROGRESS" } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [assigneeId], type: "task.assigned", title: "A task was assigned to you" });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.reassigned", title: "A task was reassigned away from you" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.reassign", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

const editSchema = z.object({ title: TITLE, description: DESCRIPTION, startAt: z.string().optional(), dueAt: z.string().optional() });

/** Only the creator may edit title, description or dates (RULES: owner/head/assignee don't author the task). Leaving `startAt` out keeps it; "" clears it. */
export async function editTask(actor: SessionUser, taskId: string, input: { title: string; description?: string; startAt?: string; dueAt?: string }): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (task.creatorId !== actor.id) throw new ServiceError("FORBIDDEN", "Only the person who filed this task can edit it.");
  const d = parse(editSchema, input);
  const { start, due } = planned(d.startAt ?? dueStr(task.startAt), d.dueAt);
  const startMoved = dueStr(start) !== dueStr(task.startAt);
  if (!startMoved && d.title === task.title && (d.description || null) === task.description && dueStr(due) === dueStr(task.dueAt)) return { changed: false };
  await write("editTask", "The task could not be saved. Nothing was changed.", async (tx) => {
    await tx.task.update({ where: { id: task.id }, data: { title: d.title, description: d.description || null, startAt: start, dueAt: due } });
    if (startMoved) await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "start", detail: { fromStart: dueStr(task.startAt), toStart: dueStr(start) } } });
    const moved = dueStr(due) !== dueStr(task.dueAt);
    if (moved) await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "due", detail: { fromDue: dueStr(task.dueAt), toDue: dueStr(due) } } });
    if (d.title !== task.title || (d.description || null) !== task.description) await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "edited" } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.edited", title: "A task you own was edited" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.edit", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

const COMMENT = z.string().trim().min(1, "Write a comment first").max(4000, "Comment is too long (max 4000)");

export async function commentOnTask(actor: SessionUser, taskId: string, text: unknown): Promise<void> {
  const task = await getTaskForHelp(actor, taskId);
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
    for (const p of people) if (ids.has(p.id) && p.id !== actor.id && (canAccessTask(p as unknown as SessionUser, task) || isTaskHelper(p, task))) mentioned.add(p.id);
  }
  await write("commentOnTask", "Your comment could not be saved. Please try again.", async (tx) => {
    await tx.taskComment.create({ data: { taskId: task.id, authorId: actor.id, body } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "comment" } });
    // Someone who is mentioned gets the mention, not a second line about the same comment.
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.creatorId, task.assigneeId].filter((id) => !mentioned.has(id)), type: "task.comment", title: "New comment on a task" });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: mentioned, type: "task.mention", title: "You were mentioned in a task comment" });
  });
}

// ---- Review (lib/task-review.ts) ---------------------------------------------------------------------------

const reviewNote = (what: string) => z.string().trim().min(REVIEW_NOTE_MIN, what).max(REVIEW_NOTE_MAX, `That is too long (max ${REVIEW_NOTE_MAX}).`);
const EVIDENCE = z.object({ note: reviewNote("Say what is finished and where to see it.") });
const CHANGES = z.object({ note: reviewNote("Say what needs to change.") });

/** Chooses who checks the work, or nobody (""). An owner may add a reviewer to a task they created, but not change or remove one. */
export async function setTaskReviewer(actor: SessionUser, taskId: string, reviewerId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  const next = reviewerId || null;
  if (next === task.reviewerId) return { changed: false };
  if (!canSetReviewer(actor, task)) throw new ServiceError("FORBIDDEN", "Only the person who created the task or the head of its department can choose the reviewer, while the task is open.");
  if (task.reviewerId && task.assigneeId === actor.id) throw new ServiceError("FORBIDDEN", "You own this task, so someone else has to change its reviewer.");
  if (!next && task.status === "IN_REVIEW") throw new ServiceError("INVALID", "This task is being reviewed. Choose another reviewer, or decide the review first.", "reviewerId");
  if (next) {
    const p = await db.user.findUnique({ where: { id: next }, select: { id: true, status: true, memberships: { select: { departmentId: true, type: true } } } });
    if (!p || !mayBeReviewer(p, task)) throw new ServiceError("INVALID", "The reviewer must be the person who created the task or the head of its department, and not its owner.", "reviewerId");
  }
  await write("setTaskReviewer", "The reviewer could not be saved. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({ where: { id: task.id, reviewerId: task.reviewerId, assigneeId: task.assigneeId, status: task.status }, data: { reviewerId: next } });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "reviewer", detail: { from: task.reviewerId, to: next } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.reviewer", title: next ? "A task you own now needs a review" : "A task you own no longer needs a review" });
    if (next && task.status === "IN_REVIEW") await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [next], type: "task.review_requested", title: "A task is ready for your review" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.reviewer", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

/** The owner says what is finished and where to see it. The note stays in the task history, never in a notification. */
export async function sendTaskForReview(actor: SessionUser, taskId: string, input: { note: unknown }): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (task.assigneeId !== actor.id) throw new ServiceError("FORBIDDEN", "Only the owner of this task can send it for review.");
  if (task.status === "IN_REVIEW") return { changed: false };
  if (!canSendForReview(actor.id, task)) throw new ServiceError("INVALID", task.reviewerId ? "Only an open task can be sent for review." : "This task has no reviewer.");
  const { note } = parse(EVIDENCE, { note: input.note ?? "" });
  await write("sendTaskForReview", "The task could not be sent for review. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({
      where: { id: task.id, status: task.status, assigneeId: actor.id, reviewerId: task.reviewerId },
      data: { status: "IN_REVIEW", ...(canAcknowledge(actor.id, task) ? { acknowledgedAt: new Date() } : {}) },
    });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    await partsFinished(tx, task.id);
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "review_requested", detail: { from: task.status, note } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.reviewerId!], type: "task.review_requested", title: "A task is ready for your review" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.review_request", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
  return { changed: true };
}

/** Approve (the task is done) or ask for changes (back to in progress, with what to change). Never by the owner, whatever their role. */
export async function decideTaskReview(actor: SessionUser, taskId: string, input: { approve: boolean; note?: unknown }): Promise<void> {
  const task = await getTaskFor(actor, taskId);
  if (task.assigneeId === actor.id) throw new ServiceError("FORBIDDEN", "You cannot review your own work.");
  if (task.status !== "IN_REVIEW") throw new ServiceError("STALE", "This task is not waiting for a review any more.");
  if (!canDecideReview(actor, task)) throw new ServiceError("FORBIDDEN", "Only the reviewer or the head of the department can decide this.");
  const note = input.approve ? null : parse(CHANGES, { note: input.note ?? "" }).note;
  await write("decideTaskReview", "The review could not be saved. Nothing was changed.", async (tx) => {
    const res = await tx.task.updateMany({
      where: { id: task.id, status: "IN_REVIEW", assigneeId: task.assigneeId, reviewerId: task.reviewerId },
      data: input.approve ? { status: "DONE", completedAt: new Date() } : { status: "IN_PROGRESS" },
    });
    if (res.count !== 1) throw new ServiceError("STALE", STALE);
    if (input.approve) { await partsFinished(tx, task.id); await tellWaiting(tx, actor.id, task.id); }
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: input.approve ? "review_approved" : "review_changes", ...(note ? { detail: { note } } : {}) } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: input.approve ? [task.assigneeId, task.creatorId] : [task.assigneeId], type: input.approve ? "task.review_approved" : "task.review_changes", title: input.approve ? "A task was approved and is done" : "Changes were asked for on a task you own" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: input.approve ? "task.review_approve" : "task.review_changes", resourceType: "task", resourceId: task.id, outcome: "success" } });
  });
}

/**
 * Someone is leaving the company: open tasks they were to review lose their reviewer, and one waiting for them goes back to its owner.
 * Its owner and creator are told, so a new reviewer can be chosen. `taskIds`: only these tasks.
 */
export async function releaseReviews(tx: Prisma.TransactionClient, actorId: string, reviewerId: string, taskIds?: string[]): Promise<number> {
  const open = await tx.task.findMany({ where: { reviewerId, status: { in: [...OPEN_STATUSES] }, ...(taskIds ? { id: { in: taskIds } } : {}) }, select: { id: true, status: true, assigneeId: true, creatorId: true } });
  for (const t of open) {
    await tx.task.update({ where: { id: t.id }, data: { reviewerId: null, ...(t.status === "IN_REVIEW" ? { status: "IN_PROGRESS" as const } : {}) } });
    await tx.taskEvent.create({ data: { taskId: t.id, actorId, type: "reviewer", detail: { from: reviewerId, to: null } } });
    if (t.status === "IN_REVIEW") await tx.taskEvent.create({ data: { taskId: t.id, actorId, type: "status", detail: { from: "IN_REVIEW", to: "IN_PROGRESS" } } });
    await notifyAboutTask(tx, { taskId: t.id, actorId, to: [t.assigneeId, t.creatorId].filter((x) => x !== reviewerId), type: "task.reviewer", title: "A task needs a new reviewer" });
  }
  return open.length;
}
