import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { MAX_LOGO_BYTES, MAX_LOGO_SIDE, MIN_LOGO_SIDE, PRINT_BOX, fitLogo, logoVersion } from "@/lib/doc-logo";
import { MAX_ADDRESS, MAX_COMPANY, MAX_CONTACT, MAX_FOOTER, MAX_PAYMENT, MAX_QUOTE_TERMS, MAX_TAGLINE, MAX_TAXID, MAX_DIGITS, MIN_DIGITS, exampleNumbers, templateFrom } from "@/lib/doc-template";
import { removeLogo, saveGstSettings, saveTemplate, uploadLogo } from "./actions";
import { STATE_OPTIONS } from "@/lib/gst";

export const dynamic = "force-dynamic";
export const metadata = { title: "Document template" };
type SP = Record<string, string | undefined>;

export default async function DocumentTemplate(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.templates.manage")) redirect("/");
  const row = await db.docTemplate.findUnique({ where: { id: "default" } });
  const t = templateFrom(row, process.env.COMPANY_NAME);
  // After a rejected save the URL carries what was typed, so nothing has to be retyped.
  const stored: SP = {
    companyName: t.companyName, tagline: t.tagline ?? "", address: t.address ?? "", email: t.email ?? "", phone: t.phone ?? "", taxId: t.taxId ?? "",
    footerText: t.footerText ?? "", paymentInfo: t.paymentInfo ?? "", quoteTerms: t.quoteTerms ?? "", accentColor: t.accentColor,
    invoicePrefix: t.invoicePrefix, quotePrefix: t.quotePrefix, numberYear: t.numberYear ? "yes" : "no", numberDigits: String(t.numberDigits),
  };
  const v = searchParams.error ? searchParams : stored;
  const version = searchParams.error ? searchParams.version ?? "0" : String(row?.version ?? 0);
  const ex = exampleNumbers(t, new Date().getUTCFullYear());
  return (
    <Shell>
      <PageHeader title="Document template" crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: "Document template" }]}
        description="The letterhead, footer and numbering used on every invoice and quotation. Numbers already issued never change."
        actions={<span className="btn-row"><Link className="btn ghost" href="/document-templates/preview">Preview invoice</Link><Link className="btn ghost" href="/document-templates/preview?kind=quotation">Preview quotation</Link></span>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <section className="panel form-narrow" aria-labelledby="gst-h" style={{ marginBottom: "1.5rem" }}>
        <h2 id="gst-h">GST</h2>
        <p className="hint">For a GST-registered company in India. When on, the tax number above is your GSTIN; invoices become tax invoices showing CGST and SGST (client in your state) or IGST (other states), the place of supply and each line&apos;s HSN/SAC code.</p>
        <form action={saveGstSettings}>
          <label className="check"><input type="checkbox" name="gstEnabled" defaultChecked={!!row?.gstEnabled} /> GST is on</label>
          <Field id="gstStateCode" label="Company's GST state" hint="Must match the first two digits of your GSTIN.">
            <select id="gstStateCode" name="gstStateCode" defaultValue={row?.gstStateCode ?? ""}>
              <option value="">Choose…</option>
              {STATE_OPTIONS.map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}
            </select>
          </Field>
          <div className="btn-row"><SubmitButton className="btn ghost">Save GST setting</SubmitButton></div>
        </form>
      </section>
      <section className="panel form-narrow" aria-labelledby="logo-h">
        <h2 id="logo-h">Logo</h2>
        <p className="muted">Printed at the top left of every invoice and quotation, above the company name. PNG or JPEG, up to {MAX_LOGO_BYTES / 1024} KB, {MIN_LOGO_SIDE} to {MAX_LOGO_SIDE} pixels on each side. A wide logo on a white or transparent background works best.</p>
        {t.logo ? (
          <div style={{ margin: "0.75rem 0", padding: "0.75rem", background: "#fff", border: "1px solid var(--border, #ddd)", display: "inline-block" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/template-logo?v=${logoVersion(t.logo)}`} alt={`${t.companyName} logo`} width={fitLogo(t.logo.width, t.logo.height, PRINT_BOX).w} height={fitLogo(t.logo.width, t.logo.height, PRINT_BOX).h} />
          </div>
        ) : <p><b>No logo yet.</b> Documents print with the company name only.</p>}
        <form action={uploadLogo} className="btn-row" style={{ alignItems: "flex-end" }}>
          <input type="hidden" name="version" value={String(row?.version ?? 0)} />
          <Field id="logo" label={t.logo ? "Replace the logo" : "Upload a logo"} required><input id="logo" name="logo" type="file" accept="image/png,image/jpeg" required /></Field>
          <SubmitButton pendingLabel="Uploading…">{t.logo ? "Replace logo" : "Upload logo"}</SubmitButton>
        </form>
        {t.logo && (
          <form action={removeLogo} style={{ marginTop: "0.5rem" }}>
            <input type="hidden" name="version" value={String(row?.version ?? 0)} />
            <ConfirmSubmit danger label="Remove logo" title="Remove the logo?" message="Invoices and quotations will print without a logo. The image file is deleted." confirmLabel="Remove logo" />
          </form>
        )}
      </section>
      <form action={saveTemplate} className="panel form-narrow">
        <input type="hidden" name="version" value={version} />
        <h2>Company</h2>
        <div className="form-grid">
          <Field id="companyName" label="Company name" required><input id="companyName" name="companyName" required maxLength={MAX_COMPANY} defaultValue={v.companyName} /></Field>
          <Field id="tagline" label="Line under the name"><input id="tagline" name="tagline" maxLength={MAX_TAGLINE} defaultValue={v.tagline} /></Field>
          <Field id="email" label="Email"><input id="email" name="email" type="email" maxLength={MAX_CONTACT} defaultValue={v.email} /></Field>
          <Field id="phone" label="Phone"><input id="phone" name="phone" maxLength={MAX_CONTACT} defaultValue={v.phone} /></Field>
          <Field id="taxId" label="Tax number"><input id="taxId" name="taxId" maxLength={MAX_TAXID} defaultValue={v.taxId} /></Field>
          <Field id="accentColor" label="Accent colour" required hint="A dark six-digit colour that reads on white paper."><input id="accentColor" name="accentColor" required maxLength={7} pattern="#[0-9A-Fa-f]{6}" defaultValue={v.accentColor} /></Field>
        </div>
        <Field id="address" label="Address"><textarea id="address" name="address" rows={3} maxLength={MAX_ADDRESS} defaultValue={v.address} /></Field>
        <h2>Text on documents</h2>
        <Field id="paymentInfo" label="Payment information" hint="Shown on invoices. Bank name and account number are fine; never a password or card number."><textarea id="paymentInfo" name="paymentInfo" rows={3} maxLength={MAX_PAYMENT} defaultValue={v.paymentInfo} /></Field>
        <Field id="quoteTerms" label="Default quotation terms" hint="Pre-filled on new quotations."><textarea id="quoteTerms" name="quoteTerms" rows={4} maxLength={MAX_QUOTE_TERMS} defaultValue={v.quoteTerms} /></Field>
        <Field id="footerText" label="Footer"><textarea id="footerText" name="footerText" rows={2} maxLength={MAX_FOOTER} defaultValue={v.footerText} /></Field>
        <h2>Numbering</h2>
        <p className="muted">Next numbers will look like {ex.invoice} and {ex.quotation}.</p>
        <div className="form-grid">
          <Field id="invoicePrefix" label="Invoice prefix" required hint="2 to 10 capital letters."><input id="invoicePrefix" name="invoicePrefix" required maxLength={10} defaultValue={v.invoicePrefix} /></Field>
          <Field id="quotePrefix" label="Quotation prefix" required hint="Must differ from the invoice prefix."><input id="quotePrefix" name="quotePrefix" required maxLength={10} defaultValue={v.quotePrefix} /></Field>
          <Field id="numberYear" label="Include the year" required><select id="numberYear" name="numberYear" defaultValue={v.numberYear}><option value="yes">Yes, restart each year</option><option value="no">No, one running count</option></select></Field>
          <Field id="numberDigits" label="Digits in the number" required><input id="numberDigits" name="numberDigits" inputMode="numeric" required min={MIN_DIGITS} max={MAX_DIGITS} defaultValue={v.numberDigits} /></Field>
        </div>
        <div className="btn-row"><SubmitButton pendingLabel="Saving…">Save template</SubmitButton></div>
      </form>
    </Shell>
  );
}
