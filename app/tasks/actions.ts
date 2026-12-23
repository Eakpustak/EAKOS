"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ackNotifyIds, ackOnAssign, ackPendingWhere, canAcknowledge } from "@/lib/task-ack";
import { verifyAssignment, verifyReassignment } from "@/lib/assignment-server";
import { parseBlockerReason } from "@/lib/blockers";
import { extractHandles, resolveHandles } from "@/lib/mentions";
import { canAccessTask, dueStr, parseDueDate, PRIORITIES, STATUSES, STATUS_LABEL } from "@/lib/tasks";
import { fail, issueField, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`${path}?${params.toString()}`);
}

const createSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long (max 200)"),
  description: z.string().trim().max(5000, "Description is too long (max 5000)").optional(),
  assigneeId: z.string().min(1, "Choose an owner"),
  departmentId: z.string().optional(),
  priority: z.enum(PRIORITIES),
  dueAt: z.string().optional(),
  clientToken: z.string().min(8).max(80),
});

/** New task form (<ActionForm>): errors come back as FormState and show next to the field; nothing typed goes into the URL. */
export async function createTask(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(() => createTaskBody(formData));
}

async function createTaskBody(formData: FormData) {
  const user = await requireUser();
  const raw = {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    assigneeId: String(formData.get("assigneeId") ?? ""),
    departmentId: String(formData.get("departmentId") ?? "") || undefined,
    priority: String(formData.get("priority") ?? "NORMAL"),
    dueAt: String(formData.get("dueAt") ?? "") || undefined,
    clientToken: String(formData.get("clientToken") ?? ""),
  };
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.issues[0].message, issueField(parsed.error.issues));
  const d = parsed.data;

  // Retry-safe: the same form submission never creates a second task.
  const existing = await db.task.findUnique({ where: { clientToken: d.clientToken } });
  if (existing) {
    if (existing.creatorId !== user.id) fail("Could not create the task.");
    redirect(`/tasks/${existing.id}`);
  }

  const due = d.dueAt ? parseDueDate(d.dueAt) : null;
  if (d.dueAt && !due) fail("Due date is not valid.", "dueAt");

  // The department decides who may own the task (Department -> head -> that department's employees). Checked here, not only in the form.
  const check = await verifyAssignment(user, d.departmentId ?? null, d.assigneeId);
  if (!check.ok) fail(check.message, "assigneeId");
  const assignee = check.assignee!;

  let taskId: string;
  try {
    const task = await db.$transaction(async (tx) => {
      const t = await tx.task.create({
        data: {
          title: d.title, description: d.description || null, priority: d.priority, dueAt: due,
          creatorId: user.id, assigneeId: assignee.id, departmentId: d.departmentId ?? null,
          clientToken: d.clientToken, ...ackOnAssign(user.id, assignee.id),
        },
      });
      await tx.taskEvent.create({ data: { taskId: t.id, actorId: user.id, type: "created", detail: { assigneeId: t.assigneeId } } });
      if (t.assigneeId !== user.id) {
        await tx.notification.create({ data: { userId: t.assigneeId, type: "task.assigned", title: "A task was assigned to you", taskId: t.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.create", resourceType: "task", resourceId: t.id, outcome: "success" } });
      return t;
    });
    taskId = task.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const t = await db.task.findUnique({ where: { clientToken: d.clientToken } });
      if (t && t.creatorId === user.id) redirect(`/tasks/${t.id}`);
    }
    console.error("createTask failed", e);
    fail("The task could not be saved. Nothing was created; please try again.");
  }
  revalidatePath("/");
  revalidatePath("/tasks");
  redirect(`/tasks/${taskId}`);
}

async function loadAccessible(taskId: string) {
  const user = await requireUser();
  const task = await db.task.findUnique({ where: { id: taskId } });
  // Same response for "missing" and "forbidden" so IDs cannot be probed.
  if (!task || !canAccessTask(user, task)) redirect("/tasks");
  return { user, task };
}

export async function updateStatus(formData: FormData) {
  const id = String(formData.get("taskId") ?? "");
  const path = `/tasks/${id}`;
  const { user, task } = await loadAccessible(id);
  const status = z.enum(STATUSES).safeParse(formData.get("status"));
  if (!status.success) back(path, "error", "Choose a valid status.");
  if (status.data === task.status) back(path, "ok", "Status unchanged.");
  // V3 slice 4.3: blocked work says why. The reason is kept on the status event; leaving Blocked needs none.
  let reason: string | null = null;
  if (status.data === "BLOCKED") {
    const r = parseBlockerReason(formData.get("reason"));
    if (!r.ok) back(path, "error", `A blocked task needs a reason. ${r.message}`);
    reason = r.reason;
  }
  // The owner acting on the task has seen it, so they are not asked to confirm as well.
  const seen = canAcknowledge(user.id, task);
  try {
    await db.$transaction(async (tx) => {
      // Optimistic guard: fails if someone else changed the status since the page loaded.
      const res = await tx.task.updateMany({
        where: { id: task.id, status: task.status, ...(seen ? { assigneeId: user.id } : {}) },
        data: { status: status.data, completedAt: status.data === "DONE" ? new Date() : null, ...(seen ? { acknowledgedAt: new Date() } : {}) },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: user.id, type: "status", detail: reason ? { from: task.status, to: status.data, reason } : { from: task.status, to: status.data } } });
      const notify = new Set([task.creatorId, task.assigneeId]);
      notify.delete(user.id);
      for (const uid of notify) {
        await tx.notification.create({ data: { userId: uid, type: "task.status", title: `Task marked ${STATUS_LABEL[status.data].toLowerCase()}`, taskId: task.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.status", resourceType: "task", resourceId: task.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This task was changed by someone else. Review it and try again.");
    console.error("updateStatus failed", e);
    back(path, "error", "The status could not be saved. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Status updated.");
}

/** The owner confirms they have seen a task someone else gave them. The people who assigned it are told. */
export async function acknowledgeTask(formData: FormData) {
  const id = String(formData.get("taskId") ?? "");
  const path = `/tasks/${id}`;
  const { user, task } = await loadAccessible(id);
  if (task.assigneeId !== user.id) back(path, "error", "Only the owner of this task can confirm it.");
  if (!canAcknowledge(user.id, task)) back(path, "ok", "Nothing to confirm on this task.");
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.task.updateMany({ where: { id: task.id, assigneeId: user.id, ...ackPendingWhere }, data: { acknowledgedAt: new Date() } });
      if (res.count !== 1) throw new Error("STALE");
      const last = await tx.taskEvent.findFirst({ where: { taskId: task.id, type: "reassigned" }, orderBy: { createdAt: "desc" }, select: { actorId: true } });
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: user.id, type: "acknowledged" } });
      for (const uid of ackNotifyIds(user.id, task.creatorId, last?.actorId ?? null)) {
        await tx.notification.create({ data: { userId: uid, type: "task.acknowledged", title: "A task you assigned was confirmed", taskId: task.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.acknowledge", resourceType: "task", resourceId: task.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This task changed since you opened it. Review it and try again.");
    console.error("acknowledgeTask failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Confirmed. The person who assigned it has been told.");
}

export async function reassignTask(formData: FormData) {
  const id = String(formData.get("taskId") ?? "");
  // A head assigning from the department page returns there. Only that one internal page is accepted, never a posted address.
  const path = String(formData.get("returnTo") ?? "") === "/department" ? "/department" : `/tasks/${id}`;
  const { user, task } = await loadAccessible(id);
  const assigneeId = String(formData.get("assigneeId") ?? "");
  if (!assigneeId) back(path, "error", "Choose a new owner.");
  if (assigneeId === task.assigneeId) back(path, "ok", "Owner unchanged.");
  // Only the creator or the head of the task's department may reassign, and only to someone in that department.
  const check = await verifyReassignment(user, task, assigneeId);
  if (!check.ok) back(path, "error", check.message);
  const assignee = { id: assigneeId };
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.task.updateMany({
        where: { id: task.id, assigneeId: task.assigneeId },
        data: { assigneeId: assignee.id, ...ackOnAssign(user.id, assignee.id) },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: user.id, type: "reassigned", detail: { from: task.assigneeId, to: assignee.id } } });
      if (assignee.id !== user.id) {
        await tx.notification.create({ data: { userId: assignee.id, type: "task.assigned", title: "A task was assigned to you", taskId: task.id } });
      }
      if (task.assigneeId !== user.id) {
        await tx.notification.create({ data: { userId: task.assigneeId, type: "task.reassigned", title: "A task was reassigned away from you", taskId: task.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.reassign", resourceType: "task", resourceId: task.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This task was changed by someone else. Review it and try again.");
    console.error("reassignTask failed", e);
    back(path, "error", "The owner could not be changed. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/tasks");
  revalidatePath("/department");
  back(path, "ok", "Owner changed.");
}

const editSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long (max 200)"),
  description: z.string().trim().max(5000, "Description is too long (max 5000)").optional(),
  dueAt: z.string().optional(),
});

/** Only the creator may edit title, description or due date (RULES: owner/head/assignee don't author the task). */
export async function editTask(formData: FormData) {
  const id = String(formData.get("taskId") ?? "");
  const path = `/tasks/${id}`;
  const { user, task } = await loadAccessible(id);
  if (task.creatorId !== user.id) back(path, "error", "Only the person who filed this task can edit it.");

  const raw = {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    dueAt: String(formData.get("dueAt") ?? "") || undefined,
  };
  const parsed = editSchema.safeParse(raw);
  if (!parsed.success) back(path, "error", parsed.error.issues[0].message);
  const d = parsed.data;

  const due = d.dueAt ? parseDueDate(d.dueAt) : null;
  if (d.dueAt && !due) back(path, "error", "Due date is not valid.");

  const noChange = d.title === task.title && (d.description || null) === task.description && dueStr(due) === dueStr(task.dueAt);
  if (noChange) back(path, "ok", "Nothing changed.");

  try {
    await db.$transaction(async (tx) => {
      await tx.task.update({ where: { id: task.id }, data: { title: d.title, description: d.description || null, dueAt: due } });
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: user.id, type: "edited" } });
      const notify = new Set([task.assigneeId]);
      notify.delete(user.id);
      for (const uid of notify) {
        await tx.notification.create({ data: { userId: uid, type: "task.edited", title: "A task you own was edited", taskId: task.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "task.edit", resourceType: "task", resourceId: task.id, outcome: "success" } });
    });
  } catch (e) {
    console.error("editTask failed", e);
    back(path, "error", "The task could not be saved. Nothing was changed.");
  }
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Task updated.");
}

export async function addComment(formData: FormData) {
  const id = String(formData.get("taskId") ?? "");
  const path = `/tasks/${id}`;
  const { user, task } = await loadAccessible(id);
  const body = z.string().trim().min(1, "Write a comment first").max(4000, "Comment is too long (max 4000)").safeParse(formData.get("body") ?? "");
  if (!body.success) back(path, "error", body.error.issues[0].message);
  // @mentions (lib/mentions.ts): only colleagues who can already open this task are told; anyone else is silently ignored.
  const handles = extractHandles(body.data!);
  const mentioned = new Set<string>();
  if (handles.length) {
    const people = await db.user.findMany({
      where: { status: "ACTIVE", OR: handles.map((h) => ({ email: { startsWith: `${h}@`, mode: "insensitive" as const } })) },
      select: { id: true, email: true, systemRole: true, memberships: { select: { departmentId: true, type: true, isPrimary: true, department: { select: { slug: true } } } } },
    });
    const ids = new Set(resolveHandles(handles, people).values());
    for (const p of people) if (ids.has(p.id) && p.id !== user.id && canAccessTask(p as unknown as Parameters<typeof canAccessTask>[0], task)) mentioned.add(p.id);
  }
  try {
    await db.$transaction(async (tx) => {
      await tx.taskComment.create({ data: { taskId: task.id, authorId: user.id, body: body.data } });
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: user.id, type: "comment" } });
      const notify = new Set([task.creatorId, task.assigneeId]);
      notify.delete(user.id);
      for (const uid of notify) {
        if (mentioned.has(uid)) continue;
        await tx.notification.create({ data: { userId: uid, type: "task.comment", title: "New comment on a task", taskId: task.id } });
      }
      for (const uid of mentioned) {
        await tx.notification.create({ data: { userId: uid, type: "task.mention", title: "You were mentioned in a task comment", taskId: task.id } });
      }
    });
  } catch (e) {
    console.error("addComment failed", e);
    back(path, "error", "Your comment could not be saved. Please try again.");
  }
  back(path, "ok", "Comment added.");
}

export async function markAllNotificationsRead() {
  const user = await requireUser();
  await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/notifications");
  redirect("/notifications");
}

