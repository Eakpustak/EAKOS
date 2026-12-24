"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/services/errors";
import * as delivery from "@/lib/services/project-delivery";

// The rules live in lib/services/project-delivery.ts. These actions only read the form and call the service.

type User = Awaited<ReturnType<typeof requireUser>>;
const g = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(formData: FormData, done: string, call: (user: User, projectId: string) => Promise<void>): Promise<never> {
  const user = await requireUser();
  const id = g(formData, "projectId"), path = `/projects/${id}`;
  let refused: ServiceError | null = null;
  try {
    await call(user, id);
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused?.code === "NOT_FOUND") redirect("/projects");
  if (!refused) { revalidatePath(path); revalidatePath("/projects"); }
  redirect(`${path}?${new URLSearchParams(refused ? { error: refused.message } : { ok: done })}`);
}

export async function setHealth(f: FormData) {
  await run(f, "Project health saved.", (u, id) => delivery.setProjectHealth(u, id, { health: g(f, "health"), note: g(f, "healthNote") }));
}
export async function raiseRisk(f: FormData) {
  await run(f, "Risk added.", (u, id) => delivery.raiseRisk(u, id, { title: g(f, "riskTitle"), plan: g(f, "riskPlan"), level: g(f, "riskLevel"), ownerId: g(f, "riskOwner"), clientToken: g(f, "clientToken") }));
}
export async function closeRisk(f: FormData) {
  await run(f, "Risk closed.", (u, id) => delivery.closeRisk(u, id, g(f, "riskId"), { outcome: g(f, "outcome") }));
}
export async function addDeliverable(f: FormData) {
  await run(f, "Deliverable added.", (u, id) => delivery.addDeliverable(u, id, { title: g(f, "deliverableTitle"), dueAt: g(f, "deliverableDue"), clientToken: g(f, "clientToken") }));
}
export async function moveDeliverable(f: FormData) {
  await run(f, "Deliverable updated.", (u, id) => delivery.moveDeliverable(u, id, g(f, "deliverableId"), { from: g(f, "from"), to: g(f, "to"), note: g(f, "note") }));
}
