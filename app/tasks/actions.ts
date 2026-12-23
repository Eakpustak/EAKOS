"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import { ServiceError } from "@/lib/services/errors";
import * as tasks from "@/lib/services/tasks";

// The rules live in lib/services/tasks.ts. These actions only read the form, call the service and say where to go next.

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

/** Runs a service call. A refusal returns to `path` with its message; a task that is missing or not theirs goes to the list. */
async function attempt<T>(path: string, call: () => Promise<T>): Promise<T> {
  let refused: ServiceError;
  try {
    return await call();
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused.code === "NOT_FOUND") redirect("/tasks");
  back(path, "error", refused.message);
}

const text = (f: FormData, name: string) => String(f.get(name) ?? "");

/** New task form (<ActionForm>): errors come back as FormState and show next to the field; nothing typed goes into the URL. */
export async function createTask(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(() => createTaskBody(formData));
}

async function createTaskBody(formData: FormData) {
  const user = await requireUser();
  let done: { taskId: string; created: boolean };
  try {
    done = await tasks.createTask(user, {
      title: text(formData, "title"),
      description: text(formData, "description"),
      assigneeId: text(formData, "assigneeId"),
      departmentId: text(formData, "departmentId") || undefined,
      priority: String(formData.get("priority") ?? "NORMAL"),
      startAt: text(formData, "startAt") || undefined,
      dueAt: text(formData, "dueAt") || undefined,
      parentId: text(formData, "parentId") || undefined,
      clientToken: text(formData, "clientToken"),
    });
  } catch (e) {
    if (e instanceof ServiceError) fail(e.message, e.field);
    throw e;
  }
  if (done.created) {
    revalidatePath("/");
    revalidatePath("/tasks");
  }
  redirect(`/tasks/${done.taskId}`);
}

export async function updateStatus(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.changeTaskStatus(user, id, { status: formData.get("status"), reason: formData.get("reason") }));
  if (!changed) back(path, "ok", "Status unchanged.");
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Status updated.");
}

/** The owner confirms they have seen a task someone gave them. */
export async function acknowledgeTask(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.acknowledgeTask(user, id));
  if (!changed) back(path, "ok", "Nothing to confirm on this task.");
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Confirmed. The person who assigned it has been told.");
}

export async function reassignTask(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  // A head assigning from the department page returns there. Only that one internal page is accepted, never a posted address.
  const path = text(formData, "returnTo") === "/department" ? "/department" : `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.reassignTask(user, id, text(formData, "assigneeId")));
  if (!changed) back(path, "ok", "Owner unchanged.");
  revalidatePath("/");
  revalidatePath("/tasks");
  revalidatePath("/department");
  back(path, "ok", "Owner changed.");
}

export async function setReviewer(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.setTaskReviewer(user, id, text(formData, "reviewerId")));
  if (!changed) back(path, "ok", "Reviewer unchanged.");
  revalidatePath("/tasks");
  back(path, "ok", "Reviewer saved.");
}

export async function sendForReview(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.sendTaskForReview(user, id, { note: formData.get("note") }));
  if (!changed) back(path, "ok", "Already waiting for the review.");
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Sent for review. The reviewer has been told.");
}

export async function decideReview(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const decision = text(formData, "decision");
  if (decision !== "approve" && decision !== "changes") back(path, "error", "Choose approve or ask for changes.");
  await attempt(path, () => tasks.decideTaskReview(user, id, { approve: decision === "approve", note: formData.get("note") }));
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", decision === "approve" ? "Approved. The task is done." : "Sent back. The owner has been told.");
}

export async function editTask(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  const { changed } = await attempt(path, () => tasks.editTask(user, id, {
    title: text(formData, "title"), description: text(formData, "description"), startAt: formData.has("startAt") ? text(formData, "startAt") : undefined, dueAt: text(formData, "dueAt") || undefined,
  }));
  if (!changed) back(path, "ok", "Nothing changed.");
  revalidatePath("/");
  revalidatePath("/tasks");
  back(path, "ok", "Task updated.");
}

export async function addComment(formData: FormData) {
  const user = await requireUser();
  const id = text(formData, "taskId");
  const path = `/tasks/${id}`;
  await attempt(path, () => tasks.commentOnTask(user, id, formData.get("body")));
  back(path, "ok", "Comment added.");
}

export async function markAllNotificationsRead() {
  const user = await requireUser();
  await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/notifications");
  redirect("/notifications");
}
