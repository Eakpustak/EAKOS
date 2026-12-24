import { Prisma } from "@prisma/client";
import { db } from "../db";
import { closesCircle, MAX_WAITS } from "../task-links";
import { isOpenTask, OPEN_STATUSES, type SessionUser } from "../tasks";
import { ServiceError } from "./errors";
import { getTaskFor } from "./tasks";

/** "This task waits for that one" (lib/task-links.ts). The person must be able to open both. */
export async function addWait(actor: SessionUser, taskId: string, dependsOnId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  if (!isOpenTask(task.status)) throw new ServiceError("INVALID", "Only an open task can wait for another one.");
  // One answer for "no such task" and "not yours to open", so ids cannot be probed.
  const target = await getTaskFor(actor, dependsOnId).catch(() => null);
  if (!target || !isOpenTask(target.status)) throw new ServiceError("INVALID", "Choose an open task that you can open.", "dependsOnId");
  if (target.id === task.id) throw new ServiceError("INVALID", "A task cannot wait for itself.", "dependsOnId");
  try {
    return await db.$transaction(async (tx) => {
      // One at a time: two people linking A to B and B to A at the same moment would otherwise make a circle.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('task-dependency'))`;
      if (await tx.taskDependency.findUnique({ where: { taskId_dependsOnId: { taskId: task.id, dependsOnId: target.id } } })) return { changed: false };
      if ((await tx.taskDependency.count({ where: { taskId: task.id } })) >= MAX_WAITS) throw new ServiceError("INVALID", `A task can wait for at most ${MAX_WAITS} others.`);
      const links = await tx.taskDependency.findMany({ where: { task: { status: { in: [...OPEN_STATUSES] } } }, select: { taskId: true, dependsOnId: true } });
      const waits = new Map<string, string[]>();
      for (const l of links) waits.set(l.taskId, [...(waits.get(l.taskId) ?? []), l.dependsOnId]);
      if (closesCircle(task.id, target.id, waits)) throw new ServiceError("INVALID", "That task already waits for this one, directly or through others.", "dependsOnId");
      await tx.taskDependency.create({ data: { taskId: task.id, dependsOnId: target.id, createdById: actor.id } });
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "waits_added" } });
      await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.wait_add", resourceType: "task", resourceId: task.id, outcome: "success", metadata: { dependsOnId: target.id } } });
      return { changed: true };
    });
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    console.error("addWait failed", e instanceof Prisma.PrismaClientKnownRequestError ? e.code : "error");
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}

/** Only the waiting task has to be openable: someone must be able to remove a link to a task they lost access to. */
export async function removeWait(actor: SessionUser, taskId: string, dependsOnId: string): Promise<{ changed: boolean }> {
  const task = await getTaskFor(actor, taskId);
  return db.$transaction(async (tx) => {
    const r = await tx.taskDependency.deleteMany({ where: { taskId: task.id, dependsOnId } });
    if (r.count === 0) return { changed: false };
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, type: "waits_removed" } });
    await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "task.wait_remove", resourceType: "task", resourceId: task.id, outcome: "success", metadata: { dependsOnId } } });
    return { changed: true };
  });
}
