import { gstSettingsProblem, normaliseGstin } from "./gst";
import { canManageRecords } from "./finance-records";
import type { ExpenseViewer } from "./expenses";
import { BAD_CHARS } from "./sales-invoices";
import type { LogoMeta } from "./doc-logo";

/**
 * Document templates for sales invoices and quotations (V2 Phase 4.3). Pure: no DB, no session.
 *
 * ONE company-wide template (a single row, id "default"). Decisions NOT confirmed by stakeholders:
 *  - Who edits it: the head of Finance & Administration (same person who manages invoices and quotations). Nobody else sees the page.
 *  - It is applied when a document is PRINTED, using the template as it is NOW. A reprint of an old invoice therefore picks up a
 *    new company address or payment details. There is no per-document snapshot yet (listed as a gap).
 *  - Numbering: a prefix (2-10 capital letters), with or without the year, zero-padded to 3-8 digits. The defaults reproduce the
 *    numbers already issued (INV-2026-0001 / QUO-2026-0001). A change affects NEW documents only; issued numbers never change.
 *  - The logo (lib/doc-logo.ts) is uploaded on its own form, not through validateTemplate, and saving the text fields never
 *    touches it. It is optional: a missing or unreadable logo file prints the document without one instead of failing.
 */

export const MAX_COMPANY = 120;
export const MAX_TAGLINE = 160;
export const MAX_ADDRESS = 300;
export const MAX_CONTACT = 120;
export const MAX_TAXID = 40;
export const MAX_FOOTER = 300;
export const MAX_PAYMENT = 600;
export const MAX_QUOTE_TERMS = 2000;
export const MIN_DIGITS = 3;
export const MAX_DIGITS = 8;
export const MIN_CONTRAST = 4.5;

export const canManageTemplate = (u: ExpenseViewer) => canManageRecords(u);

export type Template = {
  companyName: string;
  tagline: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  taxId: string | null;
  footerText: string | null;
  paymentInfo: string | null;
  quoteTerms: string | null;
  accentColor: string;
  invoicePrefix: string;
  quotePrefix: string;
  numberYear: boolean;
  numberDigits: number;
  /** Present only when a logo is stored. Not part of the form, so `validateTemplate` never returns it and `changedFields` never lists it. */
  logo?: LogoMeta;
  /** Present only while GST is on and set up (lib/gst.ts): the company GSTIN (the tax number) and its state. Saved by its own form. */
  gst?: { gstin: string; stateCode: string };
};

/** What every document uses until the head of Finance saves a template. Numbering defaults match the numbers already issued. */
export const DEFAULT_TEMPLATE: Template = {
  companyName: "EAK PUSTAK",
  tagline: null, address: null, email: null, phone: null, taxId: null, footerText: null, paymentInfo: null, quoteTerms: null,
  accentColor: "#1F4E79",
  invoicePrefix: "INV", quotePrefix: "QUO", numberYear: true, numberDigits: 4,
};

// ---- Numbering ------------------------------------------------------------------------------------------

type Numbering = Pick<Template, "numberYear" | "numberDigits">;

/** `PREFIX-2026-0001`, or `PREFIX-0001` when the year is left out. Digits are a minimum: a longer sequence is never cut. */
export function formatDocNumber(prefix: string, t: Numbering, year: number, seq: number): string {
  const n = String(seq).padStart(t.numberDigits, "0");
  return t.numberYear ? `${prefix}-${year}-${n}` : `${prefix}-${n}`;
}
/**
 * The DocCounter row that feeds a number. With the year it restarts every year (`INV-2026`, the key already in use); without the
 * year it is one running count (`INV`), so two years can never produce the same number. The prefix is part of the key, so
 * switching prefixes and back continues where it stopped instead of reissuing a number.
 */
export function docCounterKey(prefix: string, t: Pick<Template, "numberYear">, year: number): string {
  return t.numberYear ? `${prefix}-${year}` : prefix;
}

// ---- Colour ---------------------------------------------------------------------------------------------

export const HEX = /^#[0-9A-Fa-f]{6}$/;
function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
/** WCAG contrast of a #RRGGBB colour against white paper. The accent is printed as text and rules on white, so it must stay readable. */
export function contrastOnWhite(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const l = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  return 1.05 / (l + 0.05);
}

// ---- Validation -----------------------------------------------------------------------------------------

export type TemplateForm = {
  companyName: string; tagline: string; address: string; email: string; phone: string; taxId: string; footerText: string; paymentInfo: string; quoteTerms: string;
  accentColor: string; invoicePrefix: string; quotePrefix: string; numberYear: string; numberDigits: string;
};
export type TemplateOk = { ok: true; value: Template };

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const PREFIX = /^[A-Z]{2,10}$/;

export function validateTemplate(f: TemplateForm): TemplateOk | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  const text = (raw: string, label: string, max: number, multiline = false): { ok: true; v: string | null } | { ok: false; error: string } => {
    const v = raw.replace(/\r\n/g, "\n").trim();
    if (v.length > max) return { ok: false, error: `${label} is limited to ${max} characters.` };
    if (BAD_CHARS.test(v) || (!multiline && /[\n\r]/.test(v))) return { ok: false, error: `${label} contains characters that are not allowed.` };
    return { ok: true, v: v || null };
  };
  const name = text(f.companyName, "Company name", MAX_COMPANY);
  if (!name.ok) return bad(name.error);
  if (!name.v) return bad("Enter the company name.");
  const tagline = text(f.tagline, "The line under the company name", MAX_TAGLINE); if (!tagline.ok) return bad(tagline.error);
  const address = text(f.address, "Address", MAX_ADDRESS, true); if (!address.ok) return bad(address.error);
  const email = text(f.email, "Email", MAX_CONTACT); if (!email.ok) return bad(email.error);
  if (email.v && !EMAIL.test(email.v)) return bad("Enter a valid email address, or leave it empty.");
  const phone = text(f.phone, "Phone", MAX_CONTACT); if (!phone.ok) return bad(phone.error);
  const taxId = text(f.taxId, "Tax number", MAX_TAXID); if (!taxId.ok) return bad(taxId.error);
  const footer = text(f.footerText, "Footer", MAX_FOOTER, true); if (!footer.ok) return bad(footer.error);
  const pay = text(f.paymentInfo, "Payment information", MAX_PAYMENT, true); if (!pay.ok) return bad(pay.error);
  const terms = text(f.quoteTerms, "Default quotation terms", MAX_QUOTE_TERMS, true); if (!terms.ok) return bad(terms.error);

  const accent = f.accentColor.trim();
  if (!HEX.test(accent)) return bad("The accent colour must be a six-digit hex colour such as #1F4E79.");
  if (contrastOnWhite(accent) < MIN_CONTRAST) return bad("That accent colour is too light to read on white paper. Choose a darker one.");

  const invoicePrefix = f.invoicePrefix.trim().toUpperCase();
  const quotePrefix = f.quotePrefix.trim().toUpperCase();
  if (!PREFIX.test(invoicePrefix)) return bad("The invoice prefix must be 2 to 10 capital letters.");
  if (!PREFIX.test(quotePrefix)) return bad("The quotation prefix must be 2 to 10 capital letters.");
  if (invoicePrefix === quotePrefix) return bad("Invoices and quotations need different prefixes.");
  if (f.numberYear !== "yes" && f.numberYear !== "no") return bad("Choose whether numbers include the year.");
  const digits = Number(f.numberDigits);
  if (!/^\d{1,2}$/.test(f.numberDigits.trim()) || digits < MIN_DIGITS || digits > MAX_DIGITS) return bad(`The number length must be from ${MIN_DIGITS} to ${MAX_DIGITS} digits.`);

  return {
    ok: true,
    value: {
      companyName: name.v, tagline: tagline.v, address: address.v, email: email.v, phone: phone.v, taxId: taxId.v,
      footerText: footer.v, paymentInfo: pay.v, quoteTerms: terms.v, accentColor: accent.toUpperCase(),
      invoicePrefix, quotePrefix, numberYear: f.numberYear === "yes", numberDigits: digits,
    },
  };
}

/** Field names whose value differs; the audit event lists these names, never the values (payment details are not copied into the log). */
export function changedFields(before: Template, after: Template): string[] {
  return (Object.keys(after) as (keyof Template)[]).filter((k) => k !== "logo" && k !== "gst" && before[k] !== after[k]);
}

/** Row from the database (or null) to the template every page uses. A missing row means the defaults. */
export type TemplateRow = Omit<Template, "logo" | "gst"> & {
  id?: string;
  gstEnabled?: boolean; gstStateCode?: string | null;
  logoKey?: string | null; logoMime?: string | null; logoWidth?: number | null; logoHeight?: number | null; logoBytes?: number | null; logoSha256?: string | null;
};

/** The stored logo columns as one object, or undefined unless every column is present and the type is one we accept. */
export function logoFrom(row: Pick<TemplateRow, "logoKey" | "logoMime" | "logoWidth" | "logoHeight" | "logoBytes" | "logoSha256">): LogoMeta | undefined {
  const { logoKey, logoMime, logoWidth, logoHeight, logoBytes, logoSha256 } = row;
  if (!logoKey || !logoWidth || !logoHeight || !logoBytes || !logoSha256) return undefined;
  if (logoMime !== "image/png" && logoMime !== "image/jpeg") return undefined;
  return { key: logoKey, mime: logoMime, width: logoWidth, height: logoHeight, bytes: logoBytes, sha256: logoSha256 };
}

export function templateFrom(row: TemplateRow | null | undefined, envCompany?: string): Template {
  if (!row) return { ...DEFAULT_TEMPLATE, companyName: envCompany?.trim() || DEFAULT_TEMPLATE.companyName };
  const { companyName, tagline, address, email, phone, taxId, footerText, paymentInfo, quoteTerms, accentColor, invoicePrefix, quotePrefix, numberYear, numberDigits } = row;
  const logo = logoFrom(row);
  // GST only counts when the switch is on AND the settings still pass the check (a later edit of the tax number cannot leave it half set).
  const gst = row.gstEnabled && !gstSettingsProblem(true, taxId, row.gstStateCode ?? null) ? { gstin: normaliseGstin(taxId!), stateCode: row.gstStateCode! } : undefined;
  return { companyName, tagline, address, email, phone, taxId, footerText, paymentInfo, quoteTerms, accentColor, invoicePrefix, quotePrefix, numberYear, numberDigits, ...(logo ? { logo } : {}), ...(gst ? { gst } : {}) };
}

/** Example numbers shown on the settings page so the effect of a numbering choice is visible before saving. */
export function exampleNumbers(t: Template, year: number): { invoice: string; quotation: string } {
  return { invoice: formatDocNumber(t.invoicePrefix, t, year, 1), quotation: formatDocNumber(t.quotePrefix, t, year, 1) };
}
