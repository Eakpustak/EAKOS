"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { fail, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import type { AccessKind, CompanyArea } from "@/lib/company-access";
import { endCompanyAccess, giveCompanyAccess } from "@/lib/services/company-access";
import { ServiceError } from "@/lib/services/errors";

const PATH = "/admin/company-access";

export async function giveAccess(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(async () => {
    const admin = await requireAdmin();
    const g = (k: string) => String(formData.get(k) ?? "");
    try {
      await giveCompanyAccess(admin, { userId: g("userId"), kind: g("kind") as AccessKind, areas: formData.getAll("areas").map(String) as CompanyArea[], endsOn: g("endsOn"), reason: g("reason") });
    } catch (e) {
      if (e instanceof ServiceError) fail(e.message, e.field);
      throw e;
    }
    revalidatePath(PATH);
    redirect(`${PATH}?ok=${encodeURIComponent("Saved. They have been told.")}`);
  });
}

export async function endAccess(formData: FormData) {
  const admin = await requireAdmin();
  let q = new URLSearchParams({ ok: "Access ended." });
  try {
    await endCompanyAccess(admin, String(formData.get("id") ?? ""));
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e;
    q = new URLSearchParams({ error: e.message });
  }
  revalidatePath(PATH);
  redirect(`${PATH}?${q}`);
}
