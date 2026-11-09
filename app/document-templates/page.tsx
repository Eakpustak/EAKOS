import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import {
  MAX_ADDRESS, MAX_COMPANY, MAX_CONTACT, MAX_FOOTER, MAX_PAYMENT, MAX_QUOTE_TERMS, MAX_TAGLINE, MAX_TAXID, MAX_DIGITS, MIN_DIGITS,
  canManageTemplate, exampleNumbers, templateFrom,
} from "@/lib/doc-template";
import { saveTemplate } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Document template" };
type SP = Record<string, string | undefined>;

export default async function DocumentTemplate({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  if (!canManageTemplate(user)) redirect("/");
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
