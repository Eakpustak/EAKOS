import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../lib/db";
import type { SessionUser } from "../../lib/tasks";
import { ServiceError, type ServiceErrorCode } from "../../lib/services/errors";
import * as tasks from "../../lib/services/tasks";

// lib/services/tasks.ts against a real PostgreSQL: who may do what, what is written, and who is told.

after(() => db.$disconnect());
const as = (u: unknown) => u as SessionUser;
const refuses = (code: ServiceErrorCode, message?: RegExp) => (e: unknown) => {
  assert.ok(e instanceof ServiceError, String(e));
  assert.equal(e.code, code);
  if (message) assert.match(e.message, message);
  return true;
};
const told = async (taskId: string) => (await db.notification.findMany({ where: { taskId } })).map((n) => `${n.userId}:${n.type}`).sort();
const audits = (id: string) => db.auditEvent.findMany({ where: { resourceId: id }, orderBy: { createdAt: "asc" } });

async function scene() {
  const [mine, other] = [await makeDepartment("Mine"), await makeDepartment("Other")];
  const people = {
    head: as(await makePerson({ departmentId: mine.id, head: true })),
    creator: as(await makePerson({ departmentId: mine.id })),
    owner: as(await makePerson({ departmentId: mine.id })),
    colleague: as(await makePerson({ departmentId: mine.id })),
    outsider: as(await makePerson({ departmentId: other.id, head: true })),
    admin: as(await makePerson({ admin: true })),
  };
  const input = { title: "Print the catalogue", assigneeId: people.owner.id, departmentId: mine.id, priority: "NORMAL", clientToken: randomUUID() };
  const { taskId } = await tasks.createTask(people.creator, input);
  return { ...people, mine, other, input, taskId };
}

test("create: writes the task, its history, one notification and the audit row; the same submission never makes a second", async () => {
  const s = await scene();
  assert.deepEqual(await told(s.taskId), [`${s.owner.id}:task.assigned`]);
  assert.equal(await db.taskEvent.count({ where: { taskId: s.taskId, type: "created" } }), 1);
  assert.deepEqual((await audits(s.taskId)).map((a) => a.action), ["task.create"]);
  assert.deepEqual(await tasks.createTask(s.creator, s.input), { taskId: s.taskId, created: false });
  await assert.rejects(tasks.createTask(s.colleague, s.input), refuses("INVALID"), "someone else's token");

  const twice = { ...s.input, clientToken: randomUUID() };
  const both = await Promise.all([tasks.createTask(s.creator, twice), tasks.createTask(s.creator, twice)]);
  assert.equal(both[0].taskId, both[1].taskId);
  assert.equal(await db.task.count({ where: { clientToken: twice.clientToken } }), 1);
});

test("create: refuses bad input and people outside the department, and writes nothing", async () => {
  const s = await scene();
  const before = await db.task.count({ where: { creatorId: s.creator.id } });
  const next = () => ({ ...s.input, clientToken: randomUUID() });
  await assert.rejects(tasks.createTask(s.creator, { ...next(), title: " " }), (e: unknown) => refuses("INVALID", /Title is required/)(e) && (e as ServiceError).field === "title");
  await assert.rejects(tasks.createTask(s.creator, { ...next(), dueAt: "2027-02-31" }), refuses("INVALID", /Due date/));
  await assert.rejects(tasks.createTask(s.creator, { ...next(), assigneeId: s.outsider.id }), refuses("FORBIDDEN"));
  await assert.rejects(tasks.createTask(s.outsider, next()), refuses("FORBIDDEN"));
  assert.equal(await db.task.count({ where: { creatorId: s.creator.id } }), before);
});

test("someone who cannot open the task gets the same answer as for a task that does not exist, for every operation", async () => {
  const s = await scene();
  for (const who of [s.colleague, s.outsider, s.admin]) {
    for (const id of [s.taskId, "no-such-task"]) {
      await assert.rejects(tasks.changeTaskStatus(who, id, { status: "DONE" }), refuses("NOT_FOUND"));
      await assert.rejects(tasks.reassignTask(who, id, who.id), refuses("NOT_FOUND"));
      await assert.rejects(tasks.editTask(who, id, { title: "Mine now" }), refuses("NOT_FOUND"));
      await assert.rejects(tasks.commentOnTask(who, id, "hello"), refuses("NOT_FOUND"));
    }
  }
  const t = await db.task.findUniqueOrThrow({ where: { id: s.taskId } });
  assert.deepEqual([t.status, t.assigneeId, t.title], ["TODO", s.owner.id, s.input.title]);
});

test("status: blocking needs a reason, the reason stays out of notifications, and done sets the completion time", async () => {
  const s = await scene();
  await assert.rejects(tasks.changeTaskStatus(s.owner, s.taskId, { status: "BLOCKED" }), refuses("INVALID", /needs a reason/));
  await assert.rejects(tasks.changeTaskStatus(s.owner, s.taskId, { status: "NOPE" }), refuses("INVALID"));
  assert.deepEqual(await tasks.changeTaskStatus(s.owner, s.taskId, { status: "BLOCKED", reason: "Waiting for the printer" }), { changed: true });
  assert.deepEqual(await tasks.changeTaskStatus(s.owner, s.taskId, { status: "BLOCKED" }), { changed: false });
  const ev = await db.taskEvent.findFirstOrThrow({ where: { taskId: s.taskId, type: "status" } });
  assert.deepEqual(ev.detail, { from: "TODO", to: "BLOCKED", reason: "Waiting for the printer" });
  const notes = await db.notification.findMany({ where: { taskId: s.taskId, type: "task.status" } });
  assert.deepEqual(notes.map((n) => n.userId), [s.creator.id], "not the person who acted");
  assert.doesNotMatch(notes[0].title, /printer/);
  await tasks.changeTaskStatus(s.owner, s.taskId, { status: "DONE" });
  assert.ok((await db.task.findUniqueOrThrow({ where: { id: s.taskId } })).completedAt);
});

test("status: of two simultaneous changes from the same state, one wins and leaves one history row", async () => {
  const s = await scene();
  const r = await Promise.allSettled([
    tasks.changeTaskStatus(s.owner, s.taskId, { status: "IN_PROGRESS" }),
    tasks.changeTaskStatus(s.creator, s.taskId, { status: "CANCELLED", reason: "Not needed" }),
  ]);
  const won = r.filter((x) => x.status === "fulfilled").length;
  // Truly simultaneous: one is refused as stale. If one finished before the other read the task, both are valid, in order.
  for (const x of r) if (x.status === "rejected") refuses("STALE")(x.reason);
  assert.ok(won >= 1);
  assert.equal(await db.taskEvent.count({ where: { taskId: s.taskId, type: "status" } }), won);
});

test("reassign: the creator or the head only, inside the department; both owners are told", async () => {
  const s = await scene();
  await assert.rejects(tasks.reassignTask(s.owner, s.taskId, s.colleague.id), refuses("FORBIDDEN"), "the owner cannot pass it on");
  await assert.rejects(tasks.reassignTask(s.head, s.taskId, s.outsider.id), refuses("FORBIDDEN"));
  assert.deepEqual(await tasks.reassignTask(s.head, s.taskId, s.owner.id), { changed: false });
  assert.deepEqual(await tasks.reassignTask(s.head, s.taskId, s.colleague.id), { changed: true });
  assert.deepEqual(await told(s.taskId), [`${s.colleague.id}:task.assigned`, `${s.owner.id}:task.assigned`, `${s.owner.id}:task.reassigned`].sort());
  await assert.rejects(tasks.getTaskFor(s.owner, s.taskId), refuses("NOT_FOUND"), "the previous owner no longer sees it");
});

test("edit: only the creator; no change writes nothing", async () => {
  const s = await scene();
  await assert.rejects(tasks.editTask(s.owner, s.taskId, { title: "Other" }), refuses("FORBIDDEN"));
  await assert.rejects(tasks.editTask(s.head, s.taskId, { title: "Other" }), refuses("FORBIDDEN"));
  assert.deepEqual(await tasks.editTask(s.creator, s.taskId, { title: s.input.title }), { changed: false });
  assert.deepEqual(await tasks.editTask(s.creator, s.taskId, { title: "Print 200 copies", dueAt: "2027-03-01" }), { changed: true });
  assert.equal(await db.taskEvent.count({ where: { taskId: s.taskId, type: "edited" } }), 1);
  assert.ok((await told(s.taskId)).includes(`${s.owner.id}:task.edited`));
});

test("comment: a mention replaces the ordinary notification, and never reaches someone who cannot open the task", async () => {
  const s = await scene();
  const handle = (u: SessionUser) => `@${u.email.split("@")[0]}`;
  await assert.rejects(tasks.commentOnTask(s.owner, s.taskId, "   "), refuses("INVALID", /Write a comment/));
  await tasks.commentOnTask(s.owner, s.taskId, `${handle(s.creator)} ${handle(s.head)} ${handle(s.colleague)} please check`);
  assert.deepEqual((await told(s.taskId)).filter((x) => !x.endsWith("assigned")), [`${s.creator.id}:task.mention`, `${s.head.id}:task.mention`].sort());
  assert.equal(await db.taskComment.count({ where: { taskId: s.taskId } }), 1);
});

test("acknowledge: only the owner, once; the assigner is told; reassigning asks the new owner again", async () => {
  const s = await scene();
  const task = () => db.task.findUniqueOrThrow({ where: { id: s.taskId } });
  assert.equal((await task()).ackRequired, true);
  await assert.rejects(tasks.acknowledgeTask(s.creator, s.taskId), refuses("FORBIDDEN"));
  await assert.rejects(tasks.acknowledgeTask(s.outsider, s.taskId), refuses("NOT_FOUND"));
  const both = await Promise.allSettled([tasks.acknowledgeTask(s.owner, s.taskId), tasks.acknowledgeTask(s.owner, s.taskId)]);
  for (const r of both) if (r.status === "rejected") refuses("STALE")(r.reason);
  assert.equal(await db.taskEvent.count({ where: { taskId: s.taskId, type: "acknowledged" } }), 1);
  assert.equal((await told(s.taskId)).filter((x) => x === `${s.creator.id}:task.acknowledged`).length, 1);
  assert.deepEqual(await tasks.acknowledgeTask(s.owner, s.taskId), { changed: false });
  assert.equal((await task()).status, "TODO", "confirming is not starting");

  await tasks.reassignTask(s.head, s.taskId, s.colleague.id);
  const again = await task();
  assert.deepEqual([again.ackRequired, again.acknowledgedAt], [true, null]);
  await tasks.acknowledgeTask(s.colleague, s.taskId);
  assert.ok((await told(s.taskId)).includes(`${s.head.id}:task.acknowledged`), "the head who handed it over is told");
});

test("acknowledge: the owner starting work counts; someone else changing the status does not; your own task is never asked about", async () => {
  const s = await scene();
  await tasks.changeTaskStatus(s.creator, s.taskId, { status: "IN_PROGRESS" });
  const at = async () => (await db.task.findUniqueOrThrow({ where: { id: s.taskId } })).acknowledgedAt;
  assert.equal(await at(), null);
  await tasks.changeTaskStatus(s.owner, s.taskId, { status: "TODO" });
  assert.ok(await at());
  const own = await tasks.createTask(s.creator, { ...s.input, assigneeId: s.creator.id, clientToken: randomUUID() });
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: own.taskId } })).ackRequired, false);
});
