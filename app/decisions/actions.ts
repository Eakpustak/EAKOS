"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import { recordDecision } from "@/lib/services/decisions";
import { ServiceError } from "@/lib/services/errors";

export async function saveDecision(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(async () => {
    const user = await requireUser();
    const g = (k: string) => String(formData.get(k) ?? "");
    let done: { id: string };
    try {
      done = await recordDecision(user, {
        title: g("title"), decision: g("decision"), context: g("context"), place: g("place"), decidedOn: g("decidedOn"),
        meetingId: g("meetingId") || undefined, replacesId: g("replacesId") || undefined, clientToken: g("clientToken"),
      });
    } catch (e) {
      if (e instanceof ServiceError) fail(e.message, e.field);
      throw e;
    }
    revalidatePath("/decisions");
    redirect(`/decisions/${done.id}`);
  });
}
