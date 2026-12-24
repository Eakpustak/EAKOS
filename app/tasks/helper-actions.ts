"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/services/errors";
import * as helpers from "@/lib/services/task-helpers";

// The rules live in lib/services/task-helpers.ts.

async function run(formData: FormData, call: typeof helpers.addHelper, done: string): Promise<never> {
  const user = await requireUser();
  const id = String(formData.get("taskId") ?? ""), who = String(formData.get("userId") ?? "");
  let refused: ServiceError | null = null, changed = false;
  try {
    changed = (await call(user, id, who)).changed;
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused?.code === "NOT_FOUND") redirect("/tasks");
  redirect(`/tasks/${encodeURIComponent(id)}?${new URLSearchParams(refused ? { error: refused.message } : { ok: changed ? done : "Nothing changed." })}`);
}

export async function addHelper(formData: FormData) {
  await run(formData, helpers.addHelper, "Helper added. They have been told.");
}
export async function removeHelper(formData: FormData) {
  await run(formData, helpers.removeHelper, "Helper removed.");
}
