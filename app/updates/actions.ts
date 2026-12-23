"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import { ServiceError } from "@/lib/services/errors";
import { saveUpdate } from "@/lib/services/updates";

export async function saveToday(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(async () => {
    const user = await requireUser();
    const g = (k: string) => String(formData.get(k) ?? "");
    try {
      await saveUpdate(user, { done: g("done"), next: g("next"), blockers: g("blockers") });
    } catch (e) {
      if (e instanceof ServiceError) fail(e.message, e.field);
      throw e;
    }
    revalidatePath("/updates");
    redirect("/updates?ok=Saved.");
  });
}
