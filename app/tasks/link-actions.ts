"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/services/errors";
import * as links from "@/lib/services/task-links";

// The rules live in lib/services/task-links.ts.

async function run(formData: FormData, done: string, call: (user: Awaited<ReturnType<typeof requireUser>>, taskId: string, otherId: string) => Promise<{ changed: boolean }>): Promise<never> {
  const user = await requireUser();
  const id = String(formData.get("taskId") ?? "");
  let refused: ServiceError | null = null, changed = false;
  try {
    changed = (await call(user, id, String(formData.get("dependsOnId") ?? ""))).changed;
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused?.code === "NOT_FOUND") redirect("/tasks");
  redirect(`/tasks/${encodeURIComponent(id)}?${new URLSearchParams(refused ? { error: refused.message } : { ok: changed ? done : "Nothing changed." })}`);
}

export async function addWait(formData: FormData) {
  await run(formData, "Saved. The owner is told when the other task is finished.", links.addWait);
}
export async function removeWait(formData: FormData) {
  await run(formData, "Link removed.", links.removeWait);
}
