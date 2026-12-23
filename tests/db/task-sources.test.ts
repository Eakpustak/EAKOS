import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { insertTask } from "../../lib/services/tasks";
import { runTaskSchedules } from "../../lib/task-schedules-server";
import { todayStr } from "../../lib/tasks";

// Tasks that come from elsewhere (a recurring task, a project, a lead) are made like any other.

after(() => db.$disconnect());

test("a recurring task: made once however often the job runs, its owner told and asked to confirm", async () => {
  const d = await makeDepartment(), creator = await makePerson({ departmentId: d.id }), owner = await makePerson({ departmentId: d.id });
  const today = new Date(`${todayStr()}T00:00:00.000Z`);
  const s = await db.taskSchedule.create({ data: { title: "Weekly stock count", priority: "HIGH", frequency: "WEEKLY", interval: 1, anchorDay: today.getUTCDate(), leadDays: 0, nextDueOn: today, creatorId: creator.id, assigneeId: owner.id, departmentId: d.id } });
  await Promise.all([runTaskSchedules(), runTaskSchedules()]);
  await runTaskSchedules();
  const made = await db.task.findMany({ where: { scheduleId: s.id }, include: { events: true, notifications: true } });
  assert.equal(made.length, 1);
  assert.deepEqual([made[0].ackRequired, made[0].priority, made[0].creatorId], [true, "HIGH", creator.id]);
  assert.deepEqual(made[0].events.map((e) => [e.type, e.detail]), [["created", { assigneeId: owner.id, scheduleId: s.id }]]);
  assert.deepEqual(made[0].notifications.map((n) => [n.userId, n.type]), [[owner.id, "task.assigned"]]);
});

test("a project task for yourself: linked, no message, nothing to confirm", async () => {
  const d = await makeDepartment(), me = await makePerson({ departmentId: d.id });
  const p = await db.project.create({ data: { name: "Atlas", departmentId: d.id, ownerId: me.id, createdById: me.id, status: "MAINTENANCE", completedAt: new Date() } });
  const t = await db.$transaction((tx) => insertTask(tx, me.id, { title: "Fix a page", priority: "NORMAL", dueAt: null, assigneeId: me.id, departmentId: d.id, projectId: p.id, maintenance: true }));
  assert.deepEqual([t.projectId, t.maintenance, t.ackRequired], [p.id, true, false]);
  assert.equal(await db.notification.count({ where: { taskId: t.id } }), 0);
});
