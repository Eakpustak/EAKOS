import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { canAccessTask, visibleTaskWhere, type SessionUser } from "../../lib/tasks";
import { runTaskSchedules } from "../../lib/task-schedules-server";

after(() => db.$disconnect());
const as = (u: unknown) => u as SessionUser;

test("task visibility: the SQL filter and the in-memory rule agree for every persona", async () => {
  const [mine, other] = [await makeDepartment("Mine"), await makeDepartment("Other")];
  const creator = await makePerson({ departmentId: mine.id });
  const owner = await makePerson({ departmentId: mine.id });
  const people = {
    creator, owner,
    head: await makePerson({ departmentId: mine.id, head: true }),
    colleague: await makePerson({ departmentId: mine.id }),
    otherHead: await makePerson({ departmentId: other.id, head: true }),
    admin: await makePerson({ admin: true }),
  };
  const task = await db.task.create({ data: { title: "Private", creatorId: creator.id, assigneeId: owner.id, departmentId: mine.id } });
  const seen: Record<string, boolean> = {};
  for (const [name, p] of Object.entries(people)) {
    seen[name] = (await db.task.count({ where: { AND: [{ id: task.id }, visibleTaskWhere(as(p))] } })) === 1;
    assert.equal(canAccessTask(as(p), task), seen[name], name);
  }
  assert.deepEqual(seen, { creator: true, owner: true, head: true, colleague: false, otherHead: false, admin: false });
});

test("a repeated form submission cannot create a second task (unique clientToken)", async () => {
  const p = await makePerson();
  const data = { title: "Once", creatorId: p.id, assigneeId: p.id, clientToken: `tok-${p.id}` };
  const r = await Promise.allSettled([db.task.create({ data }), db.task.create({ data })]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.code, "P2002");
});

test("recurring tasks: two runs at once create exactly one task", async () => {
  const p = await makePerson();
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const s = await db.taskSchedule.create({ data: { title: "Weekly", creatorId: p.id, assigneeId: p.id, frequency: "WEEKLY", nextDueOn: today } });
  await Promise.all([runTaskSchedules(), runTaskSchedules()]);
  assert.equal(await db.task.count({ where: { scheduleId: s.id } }), 1);
  assert.ok((await db.taskSchedule.findUniqueOrThrow({ where: { id: s.id } })).nextDueOn > today, "the schedule moved on");
});

test("a failed step rolls the whole transaction back: no task without its history", async () => {
  const p = await makePerson();
  await assert.rejects(db.$transaction(async (tx) => {
    const t = await tx.task.create({ data: { title: "Half", creatorId: p.id, assigneeId: p.id } });
    await tx.taskEvent.create({ data: { taskId: t.id, actorId: "nobody", type: "created" } });
  }));
  assert.equal(await db.task.count({ where: { creatorId: p.id } }), 0);
});
