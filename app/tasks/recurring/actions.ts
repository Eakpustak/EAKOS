"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { verifyAssignment } from "@/lib/assignment-server";
import { PRIORITIES, todayStr, type SessionUser } from "@/lib/tasks";
import { parseScheduleForm } from "@/lib/task-schedules";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";

const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Who may change a schedule: its creator, or a head of its department. */
function canManageSchedule(u: SessionUser, s: { creatorId: string; departmentId: string | null }): boolean {
  return s.creatorId === u.id || (!!s.departmentId && u.memberships.some((m) => m.type === "HEAD" && m.departmentId === s.departmentId));
}

export async function createSchedule(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(async () => {
    const user = await requireUser();
    const v = parseScheduleForm({ title: g(formData, "title"), description: g(formData, "description"), frequency: g(formData, "frequency"), interval: g(formData, "interval"), startOn: g(formData, "startOn"), leadDays: g(formData, "leadDays"), priority: g(formData, "priority") }, todayStr());
    if (!v.ok) fail(v.error, v.field);
    const ok = v as Extract<typeof v, { ok: true }>;
    const priority = g(formData, "priority");
    if (!(PRIORITIES as readonly string[]).includes(priority)) fail("Choose a priority.", "priority");
    const departmentId = g(formData, "departmentId") || null;
    // Same rule as a one-off task: the department decides who may own it.
    const check = await verifyAssignment(user, departmentId, g(formData, "assigneeId"));
    if (!check.ok) fail(check.message, "assigneeId");
    await db.$transaction(async (tx) => {
      const s = await tx.taskSchedule.create({
        data: {
          title: ok.title, description: ok.description, priority: priority as (typeof PRIORITIES)[number], creatorId: user.id, assigneeId: check.assignee!.id, departmentId,
          frequency: ok.rule.frequency, interval: ok.rule.interval, anchorDay: ok.rule.anchorDay, nextDueOn: day(ok.nextDueOn), leadDays: ok.leadDays,
        },
      });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.schedule_create", resourceType: "task_schedule", resourceId: s.id, outcome: "success" } });
    });
    revalidatePath("/tasks/recurring");
    redirect(`/tasks/recurring?ok=${encodeURIComponent("Recurring task saved. The first one is created on its day.")}`);
  });
}

export async function changeSchedule(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  const op = g(formData, "op");
  const s = await db.taskSchedule.findUnique({ where: { id }, include: { assignee: { select: { status: true } } } });
  if (!s || !canManageSchedule(user, s)) redirect("/tasks/recurring");
  if (op === "resume" && s.assignee.status !== "ACTIVE") redirect(`/tasks/recurring?error=${encodeURIComponent("Its owner has left. Make a new recurring task for someone else.")}`);
  await db.$transaction(async (tx) => {
    if (op === "delete") await tx.taskSchedule.delete({ where: { id } });
    else await tx.taskSchedule.update({ where: { id }, data: { active: op === "resume" } });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: `task.schedule_${op === "delete" ? "delete" : op === "resume" ? "resume" : "pause"}`, resourceType: "task_schedule", resourceId: id, outcome: "success" } });
  });
  revalidatePath("/tasks/recurring");
  redirect(`/tasks/recurring?ok=${encodeURIComponent(op === "delete" ? "Recurring task deleted. Tasks already created stay." : op === "resume" ? "Resumed." : "Paused.")}`);
}
