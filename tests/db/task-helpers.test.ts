import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parentAccess } from "../../lib/attachments-server";
import { db } from "../../lib/db";
import { ServiceError } from "../../lib/services/errors";
import { addHelper, removeHelper } from "../../lib/services/task-helpers";
import { addWait } from "../../lib/services/task-links";
import * as tasks from "../../lib/services/tasks";
import { helpedTaskWhere, isTaskHelper } from "../../lib/task-helpers";
import { visibleTaskWhere, type SessionUser } from "../../lib/tasks";

// Helpers on a task, on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string) => (e: unknown) => e instanceof ServiceError && e.code === code;
const as = (p: unknown) => p as SessionUser;
const fresh = async (id: string) => as(await db.user.findUniqueOrThrow({ where: { id }, include: { memberships: { include: { department: true } } } }));

async function scene() {
  const d = await makeDepartment(), other = await makeDepartment();
  const [head, owner, helper, peer, stranger] = [as(await makePerson({ departmentId: d.id, head: true })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: other.id }))];
  const make = async () => (await tasks.createTask(head, { title: "Fair stall", assigneeId: owner.id, departmentId: d.id, priority: "NORMAL", clientToken: randomUUID() })).taskId;
  return { d, head, owner, helper, peer, stranger, make, id: await make() };
}

test("helpers are added by the creator or head, from the department, once", async () => {
  const s = await scene();
  await assert.rejects(addHelper(s.owner, s.id, s.helper.id), refused("FORBIDDEN"));
  await assert.rejects(addHelper(s.peer, s.id, s.helper.id), refused("NOT_FOUND"));
  for (const bad of [s.stranger.id, s.owner.id, "nobody"]) await assert.rejects(addHelper(s.head, s.id, bad), refused("INVALID"));
  const r = await Promise.all([addHelper(s.head, s.id, s.helper.id), addHelper(s.head, s.id, s.helper.id)]);
  assert.equal(r.filter((x) => x.changed).length, 1);
  assert.equal(await db.notification.count({ where: { userId: s.helper.id, taskId: s.id, type: "task.helper" } }), 1);
});

test("a helper may read, comment and attach; everything that changes the task is refused", async () => {
  const s = await scene(), another = await s.make();
  await assert.rejects(tasks.commentOnTask(s.helper, s.id, "Hello"), refused("NOT_FOUND"));
  await addHelper(s.head, s.id, s.helper.id);
  await tasks.commentOnTask(s.helper, s.id, "I can bring the table");
  assert.ok(await parentAccess(s.helper, "task", s.id));
  assert.equal(await parentAccess(s.peer, "task", s.id), null);
  const sees = (w: object) => db.task.count({ where: { AND: [{ id: s.id }, w] } });
  assert.deepEqual([await sees(helpedTaskWhere(s.helper)), await sees(helpedTaskWhere(s.peer)), await sees(visibleTaskWhere(s.helper))], [1, 0, 0]);
  for (const f of [
    () => tasks.changeTaskStatus(s.helper, s.id, { status: "DONE" }), () => tasks.editTask(s.helper, s.id, { title: "Mine" }), () => tasks.reassignTask(s.helper, s.id, s.helper.id),
    () => tasks.setTaskReviewer(s.helper, s.id, s.head.id), () => tasks.acknowledgeTask(s.helper, s.id), () => tasks.sendTaskForReview(s.helper, s.id, { note: "Finished it" }),
    () => tasks.decideTaskReview(s.helper, s.id, { approve: true }), () => addHelper(s.helper, s.id, s.peer.id), () => removeHelper(s.helper, s.id, s.owner.id), () => addWait(s.helper, s.id, another),
    () => tasks.createTask(s.helper, { title: "Part", assigneeId: s.helper.id, departmentId: s.d.id, priority: "NORMAL", clientToken: randomUUID(), parentId: s.id }),
  ]) await assert.rejects(f(), refused("NOT_FOUND"));
});

test("help ends when removed, when leaving the department, and when the helper becomes the owner", async () => {
  const s = await scene(), still = async (id: string) => isTaskHelper(await fresh(id), await db.task.findUniqueOrThrow({ where: { id: s.id }, include: { helpers: true } }));
  await addHelper(s.head, s.id, s.helper.id);
  assert.deepEqual([await removeHelper(s.helper, s.id, s.helper.id), await still(s.helper.id)], [{ changed: true }, false]);
  await assert.rejects(tasks.commentOnTask(s.helper, s.id, "Again"), refused("NOT_FOUND"));

  await addHelper(s.head, s.id, s.helper.id);
  await tasks.reassignTask(s.head, s.id, s.helper.id);
  await tasks.reassignTask(s.head, s.id, s.owner.id);
  assert.equal(await still(s.helper.id), false);

  await addHelper(s.head, s.id, s.peer.id);
  await db.departmentMembership.deleteMany({ where: { userId: s.peer.id } });
  assert.equal(await still(s.peer.id), false);
  assert.equal(await parentAccess(await fresh(s.peer.id), "task", s.id), null);
  await tasks.changeTaskStatus(s.owner, s.id, { status: "DONE" });
  await assert.rejects(addHelper(s.head, s.id, s.helper.id), refused("FORBIDDEN"));
  assert.deepEqual(await removeHelper(s.head, s.id, s.peer.id), { changed: true }, "also on a closed task");
});
