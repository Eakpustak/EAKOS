import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../lib/db";
import type { SessionUser } from "../../lib/tasks";
import { ServiceError, type ServiceErrorCode } from "../../lib/services/errors";
import * as tasks from "../../lib/services/tasks";

// Checking a task before it is done, on a real PostgreSQL.

after(() => db.$disconnect());
const as = (u: unknown) => u as SessionUser;
const refuses = (code: ServiceErrorCode, message?: RegExp) => (e: unknown) => {
  assert.ok(e instanceof ServiceError, String(e));
  assert.equal(e.code, code);
  if (message) assert.match(e.message, message);
  return true;
};
const row = (id: string) => db.task.findUniqueOrThrow({ where: { id } });
const told = async (taskId: string, type: string) => (await db.notification.findMany({ where: { taskId, type } })).map((n) => n.userId).sort();

async function scene() {
  const d = await makeDepartment();
  const [head, creator, owner, colleague] = [as(await makePerson({ departmentId: d.id, head: true })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: d.id }))];
  const { taskId } = await tasks.createTask(creator, { title: "Print the catalogue", assigneeId: owner.id, departmentId: d.id, priority: "NORMAL", clientToken: randomUUID() });
  return { d, head, creator, owner, colleague, taskId };
}
const NOTE = { note: "Final PDF is attached" };

test("review: sent, sent back, sent again, approved; each step told to the right people", async () => {
  const s = await scene();
  assert.deepEqual(await tasks.setTaskReviewer(s.creator, s.taskId, s.creator.id), { changed: true });
  await assert.rejects(tasks.changeTaskStatus(s.owner, s.taskId, { status: "DONE" }), refuses("FORBIDDEN", /has a reviewer/));
  await assert.rejects(tasks.changeTaskStatus(s.creator, s.taskId, { status: "DONE" }), refuses("FORBIDDEN"));
  await assert.rejects(tasks.changeTaskStatus(s.owner, s.taskId, { status: "IN_REVIEW" }), refuses("INVALID", /Send for review/));
  await assert.rejects(tasks.sendTaskForReview(s.owner, s.taskId, { note: " " }), refuses("INVALID", /what is finished/));
  await assert.rejects(tasks.sendTaskForReview(s.creator, s.taskId, NOTE), refuses("FORBIDDEN"));
  assert.deepEqual(await tasks.sendTaskForReview(s.owner, s.taskId, NOTE), { changed: true });
  assert.deepEqual(await tasks.sendTaskForReview(s.owner, s.taskId, NOTE), { changed: false });
  const sent = await row(s.taskId);
  assert.ok(sent.status === "IN_REVIEW" && sent.acknowledgedAt && !sent.completedAt);
  assert.deepEqual(await told(s.taskId, "task.review_requested"), [s.creator.id]);

  await assert.rejects(tasks.decideTaskReview(s.creator, s.taskId, { approve: false }), refuses("INVALID", /needs to change/));
  await tasks.decideTaskReview(s.creator, s.taskId, { approve: false, note: "Wrong cover" });
  assert.equal((await row(s.taskId)).status, "IN_PROGRESS");
  assert.deepEqual(await told(s.taskId, "task.review_changes"), [s.owner.id]);

  await tasks.sendTaskForReview(s.owner, s.taskId, NOTE);
  await tasks.decideTaskReview(s.head, s.taskId, { approve: true });
  const done = await row(s.taskId);
  assert.ok(done.status === "DONE" && done.completedAt);
  assert.deepEqual(await told(s.taskId, "task.review_approved"), [s.creator.id, s.owner.id].sort());
  await assert.rejects(tasks.decideTaskReview(s.creator, s.taskId, { approve: true }), refuses("STALE"));
  const titles = (await db.notification.findMany({ where: { taskId: s.taskId } })).map((n) => n.title).join(" ");
  assert.doesNotMatch(titles, /cover|PDF|catalogue/);
});

test("review: nobody approves their own work, whatever their role, and the database refuses it too", async () => {
  const s = await scene();
  const { taskId } = await tasks.createTask(s.creator, { title: "Head's own", assigneeId: s.head.id, departmentId: s.d.id, priority: "NORMAL", clientToken: randomUUID() });
  await assert.rejects(tasks.setTaskReviewer(s.head, taskId, s.head.id), refuses("INVALID", /not its owner/));
  await tasks.setTaskReviewer(s.creator, taskId, s.creator.id);
  await assert.rejects(tasks.setTaskReviewer(s.head, taskId, ""), refuses("FORBIDDEN", /someone else/));
  await tasks.sendTaskForReview(s.head, taskId, NOTE);
  await assert.rejects(tasks.decideTaskReview(s.head, taskId, { approve: true }), refuses("FORBIDDEN", /your own work/));
  await assert.rejects(tasks.decideTaskReview(s.colleague, taskId, { approve: true }), refuses("NOT_FOUND"));
  await assert.rejects(db.task.update({ where: { id: taskId }, data: { reviewerId: s.head.id } }), /Task_reviewer_not_owner_chk/);
  await assert.rejects(db.task.update({ where: { id: taskId }, data: { reviewerId: null } }), /Task_in_review_has_reviewer_chk/);
});

test("review: who can be chosen, and by whom", async () => {
  const s = await scene();
  await assert.rejects(tasks.setTaskReviewer(s.creator, s.taskId, s.colleague.id), refuses("INVALID"));
  await assert.rejects(tasks.setTaskReviewer(s.owner, s.taskId, s.creator.id), refuses("FORBIDDEN"));
  await tasks.setTaskReviewer(s.creator, s.taskId, s.head.id);
  assert.deepEqual(await tasks.setTaskReviewer(s.creator, s.taskId, s.head.id), { changed: false });
  await tasks.sendTaskForReview(s.owner, s.taskId, NOTE);
  await assert.rejects(tasks.setTaskReviewer(s.creator, s.taskId, ""), refuses("INVALID", /being reviewed/));
  await tasks.setTaskReviewer(s.head, s.taskId, s.creator.id);
  assert.deepEqual(await told(s.taskId, "task.review_requested"), [s.creator.id, s.head.id].sort());
});

test("review: a new owner starts it again, and the reviewer cannot become the owner", async () => {
  const s = await scene();
  await tasks.setTaskReviewer(s.creator, s.taskId, s.head.id);
  await assert.rejects(tasks.reassignTask(s.creator, s.taskId, s.head.id), refuses("INVALID", /reviews this task/));
  await tasks.sendTaskForReview(s.owner, s.taskId, NOTE);
  await tasks.reassignTask(s.creator, s.taskId, s.colleague.id);
  const t = await row(s.taskId);
  assert.deepEqual([t.status, t.assigneeId, t.reviewerId], ["IN_PROGRESS", s.colleague.id, s.head.id]);
});

test("review: two decisions at once, only one counts", async () => {
  const s = await scene();
  await tasks.setTaskReviewer(s.creator, s.taskId, s.creator.id);
  await tasks.sendTaskForReview(s.owner, s.taskId, NOTE);
  const r = await Promise.allSettled([tasks.decideTaskReview(s.creator, s.taskId, { approve: true }), tasks.decideTaskReview(s.head, s.taskId, { approve: false, note: "Not yet" })]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await db.taskEvent.count({ where: { taskId: s.taskId, type: { in: ["review_approved", "review_changes"] } } }), 1);
});

test("review: when the reviewer leaves, waiting work goes back and people are told; finished work is untouched", async () => {
  const s = await scene();
  const done = await db.task.create({ data: { title: "Old", creatorId: s.creator.id, assigneeId: s.owner.id, departmentId: s.d.id, reviewerId: s.head.id, status: "DONE", completedAt: new Date() } });
  await tasks.setTaskReviewer(s.creator, s.taskId, s.head.id);
  await tasks.sendTaskForReview(s.owner, s.taskId, NOTE);
  const admin = as(await makePerson({ admin: true }));
  assert.equal(await db.$transaction((tx) => tasks.releaseReviews(tx, admin.id, s.head.id)), 1);
  const t = await row(s.taskId);
  assert.deepEqual([t.status, t.reviewerId], ["IN_PROGRESS", null]);
  assert.equal((await row(done.id)).reviewerId, s.head.id);
  assert.ok((await told(s.taskId, "task.reviewer")).includes(s.creator.id));
});

test("cancelling a task needs a reason, kept in the history only", async () => {
  const s = await scene();
  await assert.rejects(tasks.changeTaskStatus(s.creator, s.taskId, { status: "CANCELLED" }), refuses("INVALID", /needs a reason/));
  await tasks.changeTaskStatus(s.creator, s.taskId, { status: "CANCELLED", reason: "Client changed plans" });
  const e = await db.taskEvent.findFirstOrThrow({ where: { taskId: s.taskId, type: "status" } });
  assert.equal((e.detail as { reason?: string }).reason, "Client changed plans");
});
