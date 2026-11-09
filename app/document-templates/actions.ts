"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { changedFields, templateFrom, validateTemplate } from "@/lib/doc-template";
import type { TemplateForm } from "@/lib/doc-template";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`/document-templates?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const FIELDS = ["companyName", "tagline", "address", "email", "phone", "taxId", "footerText", "paymentInfo", "quoteTerms", "accentColor", "invoicePrefix", "quotePrefix", "numberYear", "numberDigits"] as const;

export async function saveTemplate(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "finance.templates.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.write", resourceType: "doc-template", outcome: "denied" } });
    redirect("/");
  }
  const form = Object.fromEntries(FIELDS.map((k) => [k, g(formData, k)])) as TemplateForm;
  // What the person typed comes back on an error so nothing has to be retyped.
  const keep = { ...Object.fromEntries(FIELDS.map((k) => [k, form[k]])), version: g(formData, "version") };
  const v = validateTemplate(form);
  if (!v.ok) back("error", v.error, keep);
  const next = (v as Extract<typeof v, { ok: true }>).value;
  const seen = Number(g(formData, "version"));
  if (!Number.isInteger(seen) || seen < 0) back("error", "Could not submit the form. Reload and try again.", keep);

  let changed: string[] = [];
  try {
    await db.$transaction(async (tx) => {
      const row = await tx.docTemplate.findUnique({ where: { id: "default" } });
      // version 0 means "no template was saved yet when the form was opened".
      if ((row?.version ?? 0) !== seen) throw new Error("STALE");
      changed = changedFields(templateFrom(row, process.env.COMPANY_NAME), next);
      if (row) {
        const res = await tx.docTemplate.updateMany({ where: { id: "default", version: seen }, data: { ...next, version: seen + 1, updatedById: user.id } });
        if (res.count !== 1) throw new Error("STALE");
      } else {
        await tx.docTemplate.create({ data: { ...next, id: "default", version: 1, updatedById: user.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.update", resourceType: "doc-template", resourceId: "default", outcome: "success", metadata: { changed } } });
    });
  } catch (e) {
    // A concurrent first save collides on the primary key ("default"); treat it like any other stale form.
    const code = typeof e === "object" && e && "code" in e ? String((e as { code: unknown }).code) : "";
    if ((e instanceof Error && e.message === "STALE") || code === "P2002") back("error", "The template was changed by someone else since you opened it. Reload to see their version, then make your change again.", keep);
    console.error("saveTemplate failed", e);
    back("error", "That could not be saved. Nothing was changed.", keep);
  }
  revalidatePath("/document-templates");
  back("ok", changed.length ? "Template saved. New documents and every printed view use it from now on." : "Nothing changed.");
}
