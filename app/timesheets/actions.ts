"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAccessTask, todayStr } from "@/lib/tasks";
import { isTaskHelper } from "@/lib/task-helpers";
import { canAccessProject } from "@/lib/projects";
import { checkEntry, isLocked, weekOf } from "@/lib/timesheets";

const g = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function back(week: string, kind: "error" | "ok", msg: string): never {
  redirect(`/timesheets?w=${encodeURIComponent(week)}&${kind}=${encodeURIComponent(msg)}`);
}
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Log time for yourself. A task or project must be one you can open. */
export async function addTimeEntry(formData: FormData) {
  const user = await requireUser();
  const today = todayStr();
  const date = g(formData, "date");
  const week = weekOf(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today)[0];
  const sum = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? (await db.timeEntry.aggregate({ where: { userId: user.id, workDate: day(date) }, _sum: { minutes: true } }))._sum.minutes ?? 0 : 0;
  const v = checkEntry({ date, duration: g(formData, "duration"), note: g(formData, "note") }, today, sum);
  if (!v.ok) back(week, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  const [kind, refId] = g(formData, "on").split(":");
  let taskId: string | null = null, projectId: string | null = null;
  if (kind === "task" && refId) {
    const t = await db.task.findUnique({ where: { id: refId }, include: { helpers: { select: { userId: true } } } });
    if (!t || !(canAccessTask(user, t) || isTaskHelper(user, t))) back(week, "error", "Choose a task you can open.");
    taskId = t!.id; projectId = t!.projectId;
  } else if (kind === "project" && refId) {
    const p = await db.project.findUnique({ where: { id: refId }, include: { members: { select: { userId: true } } } });
    if (!p || !canAccessProject(user, p)) back(week, "error", "Choose a project you can open.");
    projectId = p!.id;
  }
  await db.timeEntry.create({ data: { userId: user.id, workDate: day(ok.date), minutes: ok.minutes, note: ok.note, taskId, projectId } });
  revalidatePath("/timesheets");
  back(week, "ok", "Time logged.");
}

export async function removeTimeEntry(formData: FormData) {
  const user = await requireUser();
  const e = await db.timeEntry.findUnique({ where: { id: g(formData, "id") } });
  if (!e || e.userId !== user.id) redirect("/timesheets");
  const iso = e.workDate.toISOString().slice(0, 10);
  const week = weekOf(iso)[0];
  if (isLocked(iso, todayStr())) back(week, "error", "That day is closed.");
  await db.timeEntry.deleteMany({ where: { id: e.id, userId: user.id } });
  revalidatePath("/timesheets");
  back(week, "ok", "Entry removed.");
}
