import { db } from "../db";
import { canSetHelpers, isTaskHelper, MAX_HELPERS, mayHelp } from "../task-helpers";
import { OPEN_STATUSES, type SessionUser } from "../tasks";
import { ServiceError } from "./errors";
import { notifyAboutTask } from "./notifications";
import { getTaskFor } from "./tasks";

/** Adding and removing helpers (lib/task-helpers.ts). Same contract as lib/services/tasks.ts. */

export async function addHelper(actor: SessionUser, taskId: string, userId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (!canSetHelpers(actor, task)) throw new ServiceError("FORBIDDEN", "Only the person who created the task or the head of its department can add helpers, while the task is open.");
  const p = await db.user.findUnique({ where: { id: userId }, select: { id: true, status: true, memberships: { select: { departmentId: true, type: true } } } });
  if (!p || !mayHelp(p, task)) throw new ServiceError("INVALID", "Choose someone from the task's department who does not own the task.", "userId");
  return db.$transaction(async (tx) => {
    // Locks the task, so the limit and the owner cannot change underneath.
    const held = await tx.task.updateMany({ where: { id: task.id, assigneeId: task.assigneeId, status: { in: [...OPEN_STATUSES] } }, data: { updatedAt: new Date() } });
    if (held.count !== 1) throw new ServiceError("STALE", "This task was changed by someone else. Review it and try again.");
    if (await tx.taskHelper.findUnique({ where: { taskId_userId: { taskId: task.id, userId: p.id } } })) return { changed: false };
    if ((await tx.taskHelper.count({ where: { taskId: task.id } })) >= MAX_HELPERS) throw new ServiceError("INVALID", `A task can have at most ${MAX_HELPERS} helpers.`);
    await tx.taskHelper.create({ data: { taskId: task.id, userId: p.id, addedById: actor.id } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "helper_added", detail: { to: p.id } } });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [p.id], type: "task.helper", title: "You were asked to help on a task" });
    await notifyAboutTask(tx, { taskId: task.id, actorId: actor.id, to: [task.assigneeId], type: "task.helper", title: "Someone was added to help on a task you own" });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.helper_add", resourceType: "task", resourceId: task.id, outcome: "success", metadata: { userId: p.id } } });
    return { changed: true };
  });
}

/** By whoever may add them, also once the task is closed; and helpers may take themselves off. */
export async function removeHelper(actor: SessionUser, taskId: string, userId: string): Promise<{ changed: boolean }> {
  const helped = userId === actor.id ? await db.task.findUnique({ where: { id: taskId }, include: { helpers: { select: { userId: true } } } }) : null;
  const self = !!helped && isTaskHelper(actor, helped);
  const task = self ? helped! : await getTaskFor(actor, taskId);
  if (!self && !canSetHelpers(actor, { ...task, status: "TODO" })) throw new ServiceError("FORBIDDEN", "Only the person who created the task or the head of its department can remove helpers.");
  return db.$transaction(async (tx) => {
    const r = await tx.taskHelper.deleteMany({ where: { taskId: task.id, userId } });
    if (r.count === 0) return { changed: false };
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "helper_removed", detail: { from: userId } } });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.helper_remove", resourceType: "task", resourceId: task.id, outcome: "success", metadata: { userId } } });
    return { changed: true };
  });
}
