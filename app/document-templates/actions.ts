"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { DEFAULT_TEMPLATE, changedFields, templateFrom, validateTemplate } from "@/lib/doc-template";
import { validateLogo } from "@/lib/doc-logo";
import { putFile, removeFile, sha256 } from "@/lib/document-storage";
import type { TemplateForm } from "@/lib/doc-template";
import { gstSettingsProblem, isStateCode, normaliseGstin } from "@/lib/gst";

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

// ---- Logo -----------------------------------------------------------------------------------------------
// The logo has its own forms. They never touch the text fields, and saving the text fields never touches the logo.

async function logoGuard() {
  const user = await requireUser();
  if (!can(user, "finance.templates.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.write", resourceType: "doc-template", outcome: "denied" } });
    redirect("/");
  }
  return user;
}
const STALE = "The template was changed by someone else since you opened it. Reload to see their version, then try again.";

export async function uploadLogo(formData: FormData) {
  const user = await logoGuard();
  const seen = Number(g(formData, "version"));
  if (!Number.isInteger(seen) || seen < 0) back("error", "Could not submit the form. Reload and try again.");
  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) back("error", "Choose an image file.");
  const f = file as File;
  // Refuse a huge file before reading it into memory (the check in validateLogo repeats on the real bytes).
  if (f.size > 1024 * 1024) back("error", "The logo is larger than 512 KB. Reduce its size and try again.");
  const bytes = new Uint8Array(await f.arrayBuffer());
  const v = validateLogo(bytes);
  if (!v.ok) back("error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;

  const key = `${randomUUID()}.${ok.ext}`;
  const logo = { logoKey: key, logoMime: ok.mime, logoWidth: ok.width, logoHeight: ok.height, logoBytes: bytes.length, logoSha256: sha256(bytes) };
  try { await putFile(key, bytes); } catch (e) {
    console.error("uploadLogo: storage write failed", e);
    back("error", "The logo could not be stored. Nothing was changed; please try again.");
  }
  let oldKey = null as string | null;
  try {
    await db.$transaction(async (tx) => {
      const row = await tx.docTemplate.findUnique({ where: { id: "default" } });
      if ((row?.version ?? 0) !== seen) throw new Error("STALE");
      oldKey = row?.logoKey ?? null;
      if (row) {
        const res = await tx.docTemplate.updateMany({ where: { id: "default", version: seen }, data: { ...logo, version: seen + 1, updatedById: user.id } });
        if (res.count !== 1) throw new Error("STALE");
      } else {
        // No template saved yet: the row is created with the built-in defaults plus the logo.
        const base = templateFrom(null, process.env.COMPANY_NAME);
        await tx.docTemplate.create({ data: { ...DEFAULT_TEMPLATE, companyName: base.companyName, ...logo, id: "default", version: 1, updatedById: user.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.logo", resourceType: "doc-template", resourceId: "default", outcome: "success", metadata: { change: oldKey ? "replaced" : "added", mime: ok.mime, width: ok.width, height: ok.height, bytes: bytes.length } } });
    });
  } catch (e) {
    // The row did not change, so the new file has no owner.
    await removeFile(key).catch((x) => console.error("uploadLogo: could not remove orphan file", x));
    const code = typeof e === "object" && e && "code" in e ? String((e as { code: unknown }).code) : "";
    if ((e instanceof Error && e.message === "STALE") || code === "P2002") back("error", STALE);
    console.error("uploadLogo failed", e);
    back("error", "That could not be saved. Nothing was changed.");
  }
  // The replaced file is no longer referenced. A failure here only leaves a stray file; the template is already correct.
  if (oldKey) await removeFile(oldKey).catch((x) => console.error("uploadLogo: row updated but the old file remains", x));
  revalidatePath("/document-templates");
  back("ok", "Logo saved. It appears on every invoice and quotation from now on.");
}

export async function removeLogo(formData: FormData) {
  const user = await logoGuard();
  const seen = Number(g(formData, "version"));
  if (!Number.isInteger(seen) || seen < 1) back("error", "Could not submit the form. Reload and try again.");
  let oldKey = null as string | null;
  try {
    await db.$transaction(async (tx) => {
      const row = await tx.docTemplate.findUnique({ where: { id: "default" } });
      if (!row || row.version !== seen) throw new Error("STALE");
      oldKey = row.logoKey;
      if (!oldKey) return;
      const res = await tx.docTemplate.updateMany({
        where: { id: "default", version: seen },
        data: { logoKey: null, logoMime: null, logoWidth: null, logoHeight: null, logoBytes: null, logoSha256: null, version: seen + 1, updatedById: user.id },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.logo", resourceType: "doc-template", resourceId: "default", outcome: "success", metadata: { change: "removed" } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back("error", STALE);
    console.error("removeLogo failed", e);
    back("error", "That could not be saved. Nothing was changed.");
  }
  if (!oldKey) back("ok", "There was no logo to remove.");
  await removeFile(oldKey).catch((x) => console.error("removeLogo: row updated but the file remains", x));
  revalidatePath("/document-templates");
  back("ok", "Logo removed. Documents print without one.");
}

/**
 * GST switch (lib/gst.ts). Its own small form: on needs the company GSTIN (the template's tax number) and a matching state. Turning it
 * on or off changes drafts the next time they are saved; invoices already sent keep the GST facts fixed on them.
 */
export async function saveGstSettings(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "finance.templates.manage")) redirect("/");
  const enabled = g(formData, "gstEnabled") === "on";
  const stateCode = g(formData, "gstStateCode").trim() || null;
  const row = await db.docTemplate.findUnique({ where: { id: "default" }, select: { taxId: true } });
  if (!row) back("error", "Save the template above first (company name and tax number), then turn GST on.");
  const problem = gstSettingsProblem(enabled, row!.taxId, stateCode);
  if (problem) back("error", problem);
  if (stateCode !== null && !isStateCode(stateCode)) back("error", "Choose a state from the list.");
  await db.$transaction([
    db.docTemplate.update({ where: { id: "default" }, data: { gstEnabled: enabled, gstStateCode: stateCode, ...(enabled ? { taxId: normaliseGstin(row!.taxId!) } : {}) } }),
    db.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.gst", resourceType: "doc-template", outcome: "success", metadata: { enabled, stateCode } } }),
  ]);
  revalidatePath("/document-templates");
  back("ok", enabled ? "GST is on. New and edited invoices show CGST and SGST, or IGST, and need HSN/SAC codes on taxed lines." : "GST is off. Invoices show one tax line again.");
}
