import { ackOnAssign } from "./task-ack";
import { db } from "./db";
import { APP_TIME_ZONE } from "./tasks";
import { planRun, type Frequency } from "./task-schedules";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/**
 * One pass: create the tasks that are due to be created today. Safe to run often and twice at once: the schedule row is advanced
 * with a guarded update (only if `nextDueOn` is still what we read) in the same transaction as the new task.
 * A schedule whose owner has left is paused and its creator told.
 */
export async function runTaskSchedules(now = new Date()): Promise<number> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(now);
  const horizon = day(today); horizon.setUTCDate(horizon.getUTCDate() + 31);
  const due = await db.taskSchedule.findMany({
    where: { active: true, nextDueOn: { lte: horizon } }, take: 500,
    include: { assignee: { select: { status: true } } },
  });
  let made = 0;
  for (const s of due) {
    const plan = planRun(iso(s.nextDueOn), s.leadDays, { frequency: s.frequency as Frequency, interval: s.interval, anchorDay: s.anchorDay }, today);
    if (!plan) continue;
    if (s.assignee.status !== "ACTIVE") {
      const r = await db.taskSchedule.updateMany({ where: { id: s.id, active: true }, data: { active: false } });
      if (r.count) await db.notification.create({ data: { userId: s.creatorId, type: "task.schedule_paused", title: "A recurring task was paused" } });
      continue;
    }
    try {
      const ok = await db.$transaction(async (tx) => {
        const r = await tx.taskSchedule.updateMany({ where: { id: s.id, active: true, nextDueOn: s.nextDueOn }, data: { nextDueOn: day(plan.nextDue), lastRunOn: day(today) } });
        if (!r.count) return false;
        const t = await tx.task.create({
          data: { title: s.title, description: s.description, priority: s.priority, dueAt: day(plan.createDue), creatorId: s.creatorId, assigneeId: s.assigneeId, departmentId: s.departmentId, scheduleId: s.id, ...ackOnAssign(s.creatorId, s.assigneeId) },
        });
        await tx.taskEvent.create({ data: { taskId: t.id, actorId: s.creatorId, type: "created", detail: { assigneeId: t.assigneeId, scheduleId: s.id } } });
        if (t.assigneeId !== s.creatorId) await tx.notification.create({ data: { userId: t.assigneeId, type: "task.assigned", title: "A task was assigned to you", taskId: t.id } });
        return true;
      });
      if (ok) made++;
    } catch (e) {
      console.error("[schedules] could not create task:", e instanceof Error ? e.message : e);
    }
  }
  return made;
}
