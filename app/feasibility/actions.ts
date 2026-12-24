"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/services/errors";
import * as feasibility from "@/lib/services/feasibility";

// The rules live in lib/services/feasibility.ts.

const g = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Runs a service call and goes to `path` with the outcome. A missing record goes to `list`. */
async function run(path: string, list: string, done: string, call: () => Promise<unknown>): Promise<never> {
  let refused: ServiceError | null = null;
  try {
    await call();
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused?.code === "NOT_FOUND") redirect(list);
  if (!refused) { revalidatePath("/feasibility"); revalidatePath("/"); }
  const url = new URL(path, "http://x");
  url.searchParams.set(refused ? "error" : "ok", refused ? refused.message : done);
  redirect(`${url.pathname}${url.search}`);
}

const dealPath = (f: FormData) => `/deals/${encodeURIComponent(g(f, "leadId"))}?tab=delivery`;

export async function askFeasibility(f: FormData) {
  const user = await requireUser();
  await run(dealPath(f), "/leads", "Asked. The department head has been told.", () => feasibility.askFeasibility(user, g(f, "leadId"), { kind: g(f, "kind"), brief: g(f, "brief") }));
}
export async function withdrawFeasibility(f: FormData) {
  const user = await requireUser();
  await run(dealPath(f), "/leads", "Withdrawn.", () => feasibility.withdrawFeasibility(user, g(f, "checkId")));
}
export async function answerFeasibility(f: FormData) {
  const user = await requireUser();
  const answer = g(f, "answer");
  await run("/feasibility", "/feasibility", "Answer saved. Sales has been told.", async () => {
    if (answer !== "yes" && answer !== "no") throw new ServiceError("INVALID", "Choose feasible or not feasible.");
    await feasibility.answerFeasibility(user, g(f, "checkId"), { feasible: answer === "yes", note: g(f, "note") });
  });
}
