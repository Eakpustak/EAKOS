import type { Template } from "./doc-template";
import { bpsToPercent, computeTotals, formatMoney, milliToQty, outstandingMinor, statusLabel } from "./sales-invoices";
import { quoteStatusLabel } from "./quotations";
import { fmtDate } from "./tasks";
import { gstSummaryText, gstTaxRows, stateLabel, type GstMode } from "./gst";

/**
 * What a downloadable PDF of a sales invoice or quotation contains (V2 Phase 4.1 / 4.2 "Generate PDF").
 * Pure: no DB, no session, no PDF library. `lib/pdf-document.ts` draws it; the routes only load rows and check access.
 *
 * It mirrors the print pages (`/sales-invoices/[id]/print`, `/quotations/[id]/print`) on purpose, so the PDF and the print view
 * say the same thing. Money is computed with `computeTotals` from the stored lines, exactly as those pages do.
 *
 * Deliberately NOT included (same rules as the print views): a quotation's internal notes, bank or login data beyond the
 * template's payment information (invoices only), and anything about who created or edited the record.
 */

export type PdfLine = { description: string; qty: string; unit: string; tax: string; amount: string };
export type PdfTotal = { label: string; value: string; bold?: boolean };
export type PdfSection = { heading: string; text: string };

export type PdfDoc = {
  kind: "invoice" | "quotation";
  title: string;
  number: string;
  statusLine: string;
  /** A large warning such as "DRAFT — not sent"; null when the document is in a normal state. */
  mark: string | null;
  company: { name: string; tagline: string | null; address: string | null; contact: string | null; taxId: string | null };
  /** Shape of the template's logo, so the drawing code can reserve room; the bytes are passed to `renderPdf` separately. Null/absent = none. */
  logo?: { mime: "image/png" | "image/jpeg"; width: number; height: number } | null;
  accent: string;
  partyLabel: string;
  party: string[];
  dates: { label: string; value: string }[];
  lines: PdfLine[];
  totals: PdfTotal[];
  sections: PdfSection[];
  footer: string | null;
};

type ClientRow = { name: string; email: string | null; address: string | null; taxId: string | null };
type LineRow = { description: string; quantityMilli: number; unitPriceMinor: number; taxBps: number; hsnSac?: string | null };

const company = (t: Template): PdfDoc["company"] => ({
  name: t.companyName, tagline: t.tagline, address: t.address,
  contact: [t.email, t.phone].filter(Boolean).join(" · ") || null,
  taxId: t.taxId ? `Tax no. ${t.taxId}` : null,
});

function party(c: ClientRow): string[] {
  return [c.name, c.address, c.email, c.taxId ? `Tax no. ${c.taxId}` : null].filter((x): x is string => !!x);
}

function lineRows(lines: LineRow[], t: ReturnType<typeof computeTotals>, currency: string): PdfLine[] {
  return lines.map((l, i) => ({
    description: l.hsnSac ? `${l.description} (${l.hsnSac.startsWith("99") ? "SAC" : "HSN"} ${l.hsnSac})` : l.description,
    qty: milliToQty(l.quantityMilli),
    unit: formatMoney(l.unitPriceMinor, currency),
    tax: l.taxBps ? `${bpsToPercent(l.taxBps)}%` : "—",
    amount: formatMoney(t.lines[i].netMinor, currency),
  }));
}

function totalsFor(currency: string, x: { subtotalMinor: number; discountMinor: number; discountBps: number; taxMinor: number; totalMinor: number }): PdfTotal[] {
  const m = (n: number) => formatMoney(n, currency);
  const out: PdfTotal[] = [{ label: "Subtotal", value: m(x.subtotalMinor) }];
  if (x.discountMinor > 0) out.push({ label: `Discount (${bpsToPercent(x.discountBps)}%)`, value: `−${m(x.discountMinor)}` });
  out.push({ label: "Tax", value: m(x.taxMinor) }, { label: "Total", value: m(x.totalMinor), bold: true });
  return out;
}

export type InvoiceRow = {
  number: string; status: string; currency: string; issueDate: Date; dueDate: Date; notes: string | null;
  subtotalMinor: number; discountMinor: number; discountBps: number; taxMinor: number; totalMinor: number; paidMinor: number;
  client: ClientRow; lines: LineRow[];
  gstMode?: string | null; placeOfSupply?: string | null; sellerGstin?: string | null; buyerGstin?: string | null;
};

export function invoicePdf(x: InvoiceRow, tpl: Template): PdfDoc {
  const t = computeTotals(x.lines, x.discountBps);
  const m = (n: number) => formatMoney(n, x.currency);
  const gst = (x.gstMode === "INTRA" || x.gstMode === "INTER" ? x.gstMode : null) as GstMode | null;
  let totals = totalsFor(x.currency, x);
  // GST invoice: CGST + SGST, or IGST, in place of the single tax line; the split always adds up to the stored tax.
  if (gst) totals = totals.flatMap((r) => (r.label === "Tax" ? gstTaxRows(gst, x.lines, t.lines).map((g) => ({ label: g.label, value: m(g.minor) })) : [r]));
  if (x.paidMinor > 0) totals.push({ label: "Paid", value: m(x.paidMinor) }, { label: "Balance due", value: m(outstandingMinor(x)), bold: true });
  const sections: PdfSection[] = [];
  if (gst && x.taxMinor > 0) sections.push({ heading: "GST summary", text: gstSummaryText(gst, x.lines, t.lines, m) });
  if (x.notes) sections.push({ heading: "Notes", text: x.notes });
  if (tpl.paymentInfo) sections.push({ heading: "Payment information", text: tpl.paymentInfo });
  return {
    kind: "invoice", title: gst ? "Tax invoice" : "Invoice", number: x.number, statusLine: `Status: ${statusLabel(x.status)}`,
    mark: x.status === "DRAFT" ? "DRAFT — not sent" : x.status === "CANCELLED" ? "CANCELLED" : null,
    company: gst && x.sellerGstin ? { ...company(tpl), taxId: `GSTIN ${x.sellerGstin}` } : company(tpl),
    logo: tpl.logo ? { mime: tpl.logo.mime, width: tpl.logo.width, height: tpl.logo.height } : null, accent: tpl.accentColor,
    partyLabel: "Bill to",
    party: gst
      ? [...party({ ...x.client, taxId: null }), x.buyerGstin ? `GSTIN ${x.buyerGstin}` : "Unregistered buyer (no GSTIN)", ...(x.placeOfSupply ? [`Place of supply: ${stateLabel(x.placeOfSupply)}`] : [])]
      : party(x.client),
    dates: [{ label: "Issued", value: fmtDate(x.issueDate) }, { label: "Due", value: fmtDate(x.dueDate) }],
    lines: lineRows(x.lines, t, x.currency), totals, sections, footer: tpl.footerText,
  };
}

export type QuotationRow = {
  number: string; status: string; currency: string; issueDate: Date; validUntil: Date; terms: string | null;
  subtotalMinor: number; discountMinor: number; discountBps: number; taxMinor: number; totalMinor: number;
  client: ClientRow; lines: LineRow[];
};

/** `shown` is the DERIVED status (an unanswered quotation past its date is EXPIRED), as on the print page. */
export function quotationPdf(x: QuotationRow, tpl: Template, shown: string): PdfDoc {
  const t = computeTotals(x.lines, x.discountBps);
  const sections: PdfSection[] = x.terms ? [{ heading: "Terms and conditions", text: x.terms }] : [];
  return {
    kind: "quotation", title: "Quotation", number: x.number, statusLine: `Status: ${quoteStatusLabel(shown)}`,
    mark: x.status === "DRAFT" ? "DRAFT — not sent" : shown === "EXPIRED" ? "EXPIRED" : x.status === "REJECTED" ? "REJECTED" : null,
    company: company(tpl), logo: tpl.logo ? { mime: tpl.logo.mime, width: tpl.logo.width, height: tpl.logo.height } : null, accent: tpl.accentColor,
    partyLabel: "Prepared for", party: party(x.client),
    dates: [{ label: "Issued", value: fmtDate(x.issueDate) }, { label: "Valid until", value: fmtDate(x.validUntil) }],
    lines: lineRows(x.lines, t, x.currency), totals: totalsFor(x.currency, x), sections, footer: tpl.footerText,
  };
}

/** `INV-2026-0001.pdf`. Numbers are generated from letters, digits and dashes, but the name is cleaned anyway: it goes into a header. */
export function pdfFileName(number: string): string {
  const base = number.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);
  return `${base || "document"}.pdf`;
}

/** Content-Disposition for the download. The name is pre-cleaned, so plain ASCII `filename` is enough. */
export const pdfDisposition = (number: string) => `attachment; filename="${pdfFileName(number)}"`;
