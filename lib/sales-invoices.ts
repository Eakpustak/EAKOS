import { hsnProblem } from "./gst";
import { CURRENCIES, MAX_MINOR, MAX_NOTE, formatMoney, isCurrency, parseAmount } from "./expenses";
import { canManageRecords, canViewRecords } from "./finance-records";
import type { ExpenseViewer } from "./expenses";

export { formatMoney, canManageRecords as canManageSales, canViewRecords as canViewSales };

/**
 * Sales invoices: invoices WE send to clients (Phase 4.1, slice 1). Pure: no DB, no session.
 * Not accounting and not a tax filing tool: it computes and records, nothing is submitted anywhere.
 *
 * UNCONFIRMED by stakeholders:
 *  - Manage = head of Finance & Administration; read = same readers as the vendor register (Finance and Operations heads).
 *  - Totals: line net = quantity x unit price; invoice discount (percent) applies to every line; tax (per line, percent) is on the
 *    discounted line. Each step rounds half up to a minor unit, per line, and the invoice totals are the sums of the rounded lines.
 *  - Statuses: DRAFT -> SENT -> PARTIALLY_PAID -> PAID, CANCELLED from DRAFT or an unpaid SENT. "Overdue" is derived.
 *  - Only a DRAFT can be edited. After sending, a mistake is cancelled (reason recorded) and re-issued.
 *  - Currency is per invoice; nothing is summed across currencies. PDF, print, quotations and templates are later slices.
 */

export const MAX_LINES = 10;
export const MAX_QTY_MILLI = 10_000_000; // 10,000.000
export const MAX_TOTAL_MINOR = 1_000_000_000; // 10,000,000.00, safely inside a 32-bit column
export const MAX_DESC = 300;
export const MAX_TERM_DAYS = 365;
export const MIN_REASON = 3;

export const STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", SENT: "Sent", PARTIALLY_PAID: "Partially paid", PAID: "Paid", CANCELLED: "Cancelled", OVERDUE: "Overdue" };
export const statusLabel = (s: string) => (Object.prototype.hasOwnProperty.call(STATUS_LABEL, s) ? STATUS_LABEL[s] : s);

// ---- Totals ---------------------------------------------------------------------------------------------

/** `hsnSac`: HSN or SAC code (lib/gst.ts), optional here; required on taxed lines only while GST is on (checked by the action). */
export type LineInput = { description: string; quantityMilli: number; unitPriceMinor: number; taxBps: number; hsnSac: string | null };
export type Totals = { subtotalMinor: number; discountMinor: number; taxMinor: number; totalMinor: number; lines: { netMinor: number; discountMinor: number; taxMinor: number }[] };

const rnd = (n: number) => Math.round(n); // positive inputs only, so half rounds up

export function computeTotals(lines: Pick<LineInput, "quantityMilli" | "unitPriceMinor" | "taxBps">[], discountBps: number): Totals {
  let subtotal = 0, discount = 0, tax = 0;
  const out = lines.map((l) => {
    const net = rnd((l.quantityMilli * l.unitPriceMinor) / 1000);
    const disc = rnd((net * discountBps) / 10_000);
    const t = rnd(((net - disc) * l.taxBps) / 10_000);
    subtotal += net; discount += disc; tax += t;
    return { netMinor: net, discountMinor: disc, taxMinor: t };
  });
  return { subtotalMinor: subtotal, discountMinor: discount, taxMinor: tax, totalMinor: subtotal - discount + tax, lines: out };
}

// ---- Parsing --------------------------------------------------------------------------------------------

export function parseQuantity(s: string): { ok: true; milli: number } | { ok: false } {
  const t = s.trim();
  if (!/^\d{1,5}(\.\d{1,3})?$/.test(t)) return { ok: false };
  const [w, f = ""] = t.split(".");
  const milli = Number(w) * 1000 + Number(f.padEnd(3, "0"));
  return milli > 0 && milli <= MAX_QTY_MILLI ? { ok: true, milli } : { ok: false };
}

/** Percent with up to two decimals, 0 to 100, to basis points. Blank means 0. */
export function parsePercent(s: string): { ok: true; bps: number } | { ok: false } {
  const t = s.trim();
  if (t === "") return { ok: true, bps: 0 };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return { ok: false };
  const [w, f = ""] = t.split(".");
  const bps = Number(w) * 100 + Number(f.padEnd(2, "0"));
  return bps <= 10_000 ? { ok: true, bps } : { ok: false };
}

export const bpsToPercent = (bps: number) => (bps % 100 === 0 ? String(bps / 100) : (bps / 100).toFixed(2));
export const milliToQty = (m: number) => (m % 1000 === 0 ? String(m / 1000) : (m / 1000).toFixed(3).replace(/0+$/, ""));
export const minorToInput = (n: number) => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const asUtc = (s: string) => new Date(`${s}T00:00:00.000Z`);
function validDate(s: string): boolean {
  if (!dateRe.test(s)) return false;
  const d = asUtc(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const DAY = 86_400_000;
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/;

// Shared with lib/quotations.ts.
export { validDate, asUtc, DAY, BAD as BAD_CHARS };

export const LINE_SLOTS = MAX_LINES;
export type RawRow = { d: string; q: string; p: string; t: string; h?: string };
export type InvoiceForm = { clientId: string; currency: string; issueDate: string; dueDate: string; discount: string; notes: string; rows: RawRow[] };
export type InvoiceOk = { ok: true; clientId: string; currency: string; issueDate: string; dueDate: string; discountBps: number; notes: string | null; lines: LineInput[]; totals: Totals };

/**
 * Line items shared by invoices and quotations (Phase 4.2 reuses this instead of copying it).
 * `noun` only changes the wording of two messages; the rules are identical.
 */
export function validateLines(rows: RawRow[], currency: string, discountBps: number, noun: "invoice" | "quotation" = "invoice"): { ok: true; lines: LineInput[]; totals: Totals } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  const lines: LineInput[] = [];
  for (let i = 0; i < Math.min(rows.length, MAX_LINES); i++) {
    const r = rows[i];
    const d = r.d.trim();
    const h = (r.h ?? "").trim();
    if (!d && !r.q.trim() && !r.p.trim() && !r.t.trim() && !h) continue; // untouched row
    if (!d) return bad(`Line ${i + 1}: add a description.`);
    if (d.length > MAX_DESC) return bad(`Line ${i + 1}: the description is limited to ${MAX_DESC} characters.`);
    if (BAD.test(d)) return bad(`Line ${i + 1}: the description contains characters that are not allowed.`);
    const q = parseQuantity(r.q);
    if (!q.ok) return bad(`Line ${i + 1}: quantity must be more than 0 and at most 10000, with up to three decimals.`);
    const p = parseAmount(r.p);
    if (!p.ok) return bad(`Line ${i + 1}: ${p.error}`);
    const t = parsePercent(r.t);
    if (!t.ok) return bad(`Line ${i + 1}: tax must be a percentage from 0 to 100, with up to two decimals.`);
    const net = Math.round((q.milli * p.minor) / 1000);
    if (net <= 0) return bad(`Line ${i + 1}: the line amount rounds to zero.`);
    if (net > MAX_MINOR) return bad(`Line ${i + 1}: the line amount is above the limit of ${formatMoney(MAX_MINOR, currency)}.`);
    const hp = hsnProblem(h);
    if (hp) return bad(`Line ${i + 1}: ${hp}`);
    lines.push({ description: d, quantityMilli: q.milli, unitPriceMinor: p.minor, taxBps: t.bps, hsnSac: h || null });
  }
  if (lines.length === 0) return bad("Add at least one line item.");
  if (rows.length > MAX_LINES && rows.slice(MAX_LINES).some((r) => r.d.trim() || r.q.trim() || r.p.trim())) return bad(`${noun === "invoice" ? "An invoice" : "A quotation"} holds at most ${MAX_LINES} lines.`);
  const totals = computeTotals(lines, discountBps);
  if (totals.totalMinor <= 0) return bad(`The ${noun} total must be more than zero.`);
  if (totals.totalMinor > MAX_TOTAL_MINOR) return bad(`The total is above the limit of ${formatMoney(MAX_TOTAL_MINOR, currency)}.`);
  return { ok: true, lines, totals };
}

export function validateInvoice(f: InvoiceForm): InvoiceOk | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!f.clientId) return bad("Choose a client.");
  if (!isCurrency(f.currency)) return bad(`Currency must be one of ${CURRENCIES.join(", ")}.`);
  if (!validDate(f.issueDate)) return bad("Enter the issue date.");
  if (!validDate(f.dueDate)) return bad("Enter the due date.");
  const gap = (asUtc(f.dueDate).getTime() - asUtc(f.issueDate).getTime()) / DAY;
  if (gap < 0) return bad("The due date cannot be before the issue date.");
  if (gap > MAX_TERM_DAYS) return bad(`The due date is more than ${MAX_TERM_DAYS} days after the issue date.`);
  const disc = parsePercent(f.discount);
  if (!disc.ok) return bad("Discount must be a percentage from 0 to 100, with up to two decimals.");
  const notes = f.notes.trim();
  if (notes.length > MAX_NOTE) return bad(`Notes are limited to ${MAX_NOTE} characters.`);
  if (BAD.test(notes)) return bad("Notes contain characters that are not allowed.");

  const ls = validateLines(f.rows, f.currency, disc.bps, "invoice");
  if (!ls.ok) return bad(ls.error);
  const { lines, totals } = ls;
  return { ok: true, clientId: f.clientId, currency: f.currency, issueDate: f.issueDate, dueDate: f.dueDate, discountBps: disc.bps, notes: notes || null, lines, totals };
}

// ---- Numbering ------------------------------------------------------------------------------------------

export const counterKey = (year: number) => `INV-${year}`;
export const formatNumber = (year: number, seq: number) => `INV-${year}-${String(seq).padStart(4, "0")}`;

// ---- Status ---------------------------------------------------------------------------------------------

/** Stored status, or "OVERDUE" for a sent or part-paid invoice past its due date. */
export function displayStatus(status: string, dueISO: string, todayISO: string): string {
  return (status === "SENT" || status === "PARTIALLY_PAID") && dueISO < todayISO ? "OVERDUE" : status;
}
export const outstandingMinor = (i: { totalMinor: number; paidMinor: number }) => Math.max(0, i.totalMinor - i.paidMinor);

export type InvoiceAction = "send" | "pay" | "cancel";
export type InvoiceLike = { status: string; totalMinor: number; paidMinor: number };

export function availableInvoiceActions(u: ExpenseViewer, i: InvoiceLike): InvoiceAction[] {
  if (!canManageRecords(u)) return [];
  switch (i.status) {
    case "DRAFT": return ["send", "cancel"];
    case "SENT": return i.paidMinor === 0 ? ["pay", "cancel"] : ["pay"];
    case "PARTIALLY_PAID": return ["pay"];
    default: return [];
  }
}
export const canEditInvoice = (u: ExpenseViewer, i: { status: string }) => canManageRecords(u) && i.status === "DRAFT";

export type InvoiceDecision =
  | { ok: true; to: "SENT" | "PARTIALLY_PAID" | "PAID" | "CANCELLED"; paidMinor: number; amountMinor: number | null; comment: string | null }
  | { ok: false; code: "FORBIDDEN" | "BAD_STATE" | "INVALID"; message: string };

export function decideInvoice(u: ExpenseViewer, i: InvoiceLike, action: string, text: string, amountInput: string): InvoiceDecision {
  const no = (code: "FORBIDDEN" | "BAD_STATE" | "INVALID", message: string): InvoiceDecision => ({ ok: false, code, message });
  if (!canManageRecords(u)) return no("FORBIDDEN", "Only the head of Finance can change an invoice.");
  if (action !== "send" && action !== "pay" && action !== "cancel") return no("INVALID", "Unknown action.");
  if (!availableInvoiceActions(u, i).includes(action)) return no("BAD_STATE", "That is not possible for an invoice in this state.");
  const t = text.trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t) || t.length > 1000) return no("INVALID", "The text is too long or contains characters that are not allowed.");
  if (action === "send") return { ok: true, to: "SENT", paidMinor: i.paidMinor, amountMinor: null, comment: null };
  if (action === "cancel") {
    if (i.status === "SENT" && t.length < MIN_REASON) return no("INVALID", "Give a reason for cancelling a sent invoice.");
    return { ok: true, to: "CANCELLED", paidMinor: i.paidMinor, amountMinor: null, comment: t || null };
  }
  const a = parseAmount(amountInput);
  if (!a.ok) return no("INVALID", a.error);
  if (a.minor > outstandingMinor(i)) return no("INVALID", `That is more than the amount still owed (${minorToInput(outstandingMinor(i))}).`);
  if (t.length < MIN_REASON) return no("INVALID", "Enter a payment reference (for example a transfer or cheque number).");
  const paid = i.paidMinor + a.minor;
  return { ok: true, to: paid === i.totalMinor ? "PAID" : "PARTIALLY_PAID", paidMinor: paid, amountMinor: a.minor, comment: t };
}
