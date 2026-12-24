"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import { decideRequest, requestApproval, withdrawRequest } from "@/lib/services/approvals";
import { ServiceError } from "@/lib/services/errors";

// The rules live in lib/services/approvals.ts.

const g = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function createRequest(_prev: FormState, f: FormData): Promise<FormState> {
  return runForm(async () => {
    const user = await requireUser();
    let made: { id: string };
    try {
      made = await requestApproval(user, {
        type: g(f, "type"), title: g(f, "title"), details: g(f, "details"), projectId: g(f, "projectId"),
        approverIds: ["approverIds", "approver2", "approver3"].map((k) => g(f, k)).filter(Boolean), clientToken: g(f, "clientToken"),
      });
    } catch (e) {
      if (e instanceof ServiceError) fail(e.message, e.field);
      throw e;
    }
    revalidatePath("/requests");
    redirect(`/requests/${made.id}`);
  });
}

async function run(f: FormData, done: string, call: (id: string) => Promise<unknown>): Promise<never> {
  const id = g(f, "requestId");
  let refused: ServiceError | null = null;
  try {
    await call(id);
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    refused = e;
  }
  if (refused?.code === "NOT_FOUND") redirect("/requests");
  if (!refused) { revalidatePath("/requests"); revalidatePath("/approvals"); revalidatePath("/"); }
  redirect(`/requests/${encodeURIComponent(id)}?${new URLSearchParams(refused ? { error: refused.message } : { ok: done })}`);
}

export async function decide(f: FormData) {
  const user = await requireUser();
  const answer = g(f, "answer");
  await run(f, answer === "approve" ? "Approved." : "Rejected. They have been told.", async (id) => {
    if (answer !== "approve" && answer !== "reject") throw new ServiceError("INVALID", "Choose approve or reject.");
    await decideRequest(user, id, { stepId: g(f, "stepId"), approve: answer === "approve", note: g(f, "note") });
  });
}

export async function withdraw(f: FormData) {
  const user = await requireUser();
  await run(f, "Request withdrawn.", (id) => withdrawRequest(user, id));
}
