import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../lib/db";
import { ServiceError } from "../../lib/services/errors";
import { addWait, removeWait } from "../../lib/services/task-links";
import { changeTaskStatus, createTask, decideTaskReview, editTask, sendTaskForReview, setTaskReviewer } from "../../lib/services/tasks";
import type { SessionUser } from "../../lib/tasks";

// Smaller tasks, waiting tasks and due-date history on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);
const as = (p: unknown) => p as SessionUser;

async function scene() {
  const d = await makeDepartment();
  const [head, worker, other] = [as(await makePerson({ departmentId: d.id, head: true })), as(await makePerson({ departmentId: d.id })), as(await makePerson({ departmentId: (await makeDepartment()).id }))];
  const make = async (title: string, over: { parentId?: string; assigneeId?: string } = {}) =>
    (await createTask(head, { title, assigneeId: worker.id, departmentId: d.id, priority: "NORMAL", clientToken: randomUUID(), ...over })).taskId;
  const status = async (id: string) => (await db.task.findUniqueOrThrow({ where: { id } })).status;
  return { d, head, worker, other, make, status };
}

test("a task ends after its parts; parts are one level deep and cannot reopen inside a finished task", async () => {
  const s = await scene();
  const whole = await s.make("Book"), part = await s.make("Cover", { parentId: whole });
  await assert.rejects(s.make("Cover colours", { parentId: part }), refused("INVALID", /split again/));
  await assert.rejects(createTask(s.other, { title: "Mine", assigneeId: s.other.id, priority: "NORMAL", clientToken: randomUUID(), parentId: whole }), refused("NOT_FOUND"));
  for (const to of ["DONE", "CANCELLED"]) await assert.rejects(changeTaskStatus(s.head, whole, { status: to, reason: "No longer needed" }), refused("INVALID", /1 smaller task is still open/));
  assert.equal(await s.status(whole), "TODO", "a refusal changes nothing");
  await changeTaskStatus(s.worker, part, { status: "DONE" });
  await changeTaskStatus(s.head, whole, { status: "DONE" });
  await assert.rejects(changeTaskStatus(s.worker, part, { status: "TODO" }), refused("INVALID", /Reopen that one first/));
  await assert.rejects(s.make("Late part", { parentId: whole }), refused("INVALID", /closed/));
});

test("a review also waits for the parts", async () => {
  const s = await scene();
  const whole = await s.make("Book"), part = await s.make("Cover", { parentId: whole });
  await setTaskReviewer(s.head, whole, s.head.id);
  await assert.rejects(sendTaskForReview(s.worker, whole, { note: "All finished" }), refused("INVALID", /still open/));
  await changeTaskStatus(s.worker, part, { status: "DONE" });
  await sendTaskForReview(s.worker, whole, { note: "All finished" });
  await s.make("One more", { parentId: whole });
  await assert.rejects(decideTaskReview(s.head, whole, { approve: true }), refused("INVALID", /still open/));
  assert.equal(await s.status(whole), "IN_REVIEW");
});

test("finishing a task and adding a part to it at the same moment cannot both win", async () => {
  const s = await scene();
  for (let i = 0; i < 5; i++) {
    const whole = await s.make(`Race ${i}`);
    const [end, add] = await Promise.allSettled([changeTaskStatus(s.head, whole, { status: "DONE" }), s.make("Part", { parentId: whole })]);
    assert.notEqual(end.status === "fulfilled", add.status === "fulfilled");
  }
});

test("waiting: both tasks must be openable, circles are refused even at the same moment, and the owner is told once all are finished", async () => {
  const s = await scene();
  const [a, b, c] = [await s.make("A"), await s.make("B"), await s.make("C")];
  const foreign = (await createTask(s.other, { title: "Theirs", assigneeId: s.other.id, priority: "NORMAL", clientToken: randomUUID() })).taskId;
  await assert.rejects(addWait(s.head, a, foreign), refused("INVALID", /you can open/));
  await assert.rejects(addWait(s.other, a, foreign), refused("NOT_FOUND"));
  const both = await Promise.allSettled([addWait(s.head, a, b), addWait(s.head, b, a)]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1);
  await db.taskDependency.deleteMany({ where: { taskId: { in: [a, b] } } });
  await addWait(s.head, a, b);
  await addWait(s.head, b, c);
  assert.deepEqual(await addWait(s.head, a, b), { changed: false });
  await assert.rejects(addWait(s.head, c, a), refused("INVALID", /already waits/));
  await addWait(s.head, a, c);
  const told = () => db.notification.count({ where: { userId: s.worker.id, taskId: a, type: "task.ready" } });
  await changeTaskStatus(s.head, c, { status: "DONE" });
  assert.equal(await told(), 0, "B is still open");
  await changeTaskStatus(s.head, b, { status: "CANCELLED", reason: "Not needed" });
  assert.equal(await told(), 1);
  assert.deepEqual([await removeWait(s.head, a, b), await removeWait(s.head, a, b)], [{ changed: true }, { changed: false }]);
});

test("moving the due date is kept with both dates", async () => {
  const s = await scene();
  const id = await s.make("Dates");
  await editTask(s.head, id, { title: "Dates", dueAt: "2099-01-05" });
  await editTask(s.head, id, { title: "Dates", dueAt: "2099-02-05" });
  const e = await db.taskEvent.findMany({ where: { taskId: id, type: { in: ["due", "edited"] } }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(e.map((x) => [x.type, x.detail]), [["due", { fromDue: "", toDue: "2099-01-05" }], ["due", { fromDue: "2099-01-05", toDue: "2099-02-05" }]]);
});

test("start date: never after the due date, kept unless changed, and its changes are in the history", async () => {
  const s = await scene();
  const make = (startAt: string, dueAt?: string) => createTask(s.head, { title: "Plan", assigneeId: s.head.id, departmentId: s.d.id, priority: "NORMAL", startAt, dueAt, clientToken: randomUUID() });
  const bad = (m: RegExp) => (e: unknown) => e instanceof ServiceError && e.code === "INVALID" && e.field === "startAt" && m.test(e.message);
  await assert.rejects(make("2099-02-02", "2099-02-01"), bad(/after the due date/));
  await assert.rejects(make("soon"), bad(/not valid/));
  const { taskId } = await make("2099-02-01", "2099-02-01");
  const start = async () => (await db.task.findUniqueOrThrow({ where: { id: taskId } })).startAt?.toISOString().slice(0, 10) ?? null;
  await editTask(s.head, taskId, { title: "Plan B", dueAt: "2099-02-05" });
  assert.equal(await start(), "2099-02-01", "a form without the field keeps it");
  await assert.rejects(editTask(s.head, taskId, { title: "Plan B", dueAt: "2099-01-01" }), bad(/after the due date/));
  await editTask(s.head, taskId, { title: "Plan B", dueAt: "2099-02-05", startAt: "" });
  assert.equal(await start(), null);
  const e = await db.taskEvent.findMany({ where: { taskId, type: "start" } });
  assert.deepEqual(e.map((x) => x.detail), [{ fromStart: "2099-02-01", toStart: "" }]);
});
