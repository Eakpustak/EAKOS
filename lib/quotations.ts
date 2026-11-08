import { CURRENCIES, MAX_NOTE, isCurrency } from "./expenses";
import { canManageRecords, canViewRecords } from "./finance-records";
import type { ExpenseViewer } from "./expenses";
import { BAD_CHARS, DAY, MAX_TERM_DAYS, MIN_REASON, asUtc, parsePercent, validDate, validateLines } from "./sales-invoices";
import type { LineInput, RawRow, Totals } from "./sales-invoices";

export { canManageRecords as canManageQuotes, canViewRecords as canViewQuotes };

/**
 * Sales quotations: offers WE send to clients (V2 Phase 4.2). Pure: no DB, no session.
 * Not a contract tool and not accounting: nothing is submitted anywhere and no money moves.
 *
 * UNCONFIRMED by stakeholders:
 *  - Same people as sales invoices: manage = head of Finance & Administration; read = Finance + Operations heads.
 *  - Statuses: DRAFT -> SENT -> ACCEPTED | REJECTED; ACCEPTED -> CONVERTED. "Expired" is DERIVED (a SENT quotation past its
 *    valid-until date); it is never stored, and an expired quotation can no longer be accepted or rejected.
 *  - Only a DRAFT can be edited (same rule as invoices). A wrong SENT quotation is left to expire or be rejected, and a new one issued.
 *  - Converting an ACCEPTED quotation creates a DRAFT sales invoice (same client, currency, discount and lines). The Finance head
 *    still reviews and sends it. A quotation converts at most once. Acceptance is not time-limited: a quotation accepted in time
 *    can be converted after its valid-until date.
 *  - Money maths is the invoice maths (computeTotals), so a converted invoice has exactly the quotation's total.
 */

export const MAX_TERMS = 2000;
export const MAX_VALID_DAYS = 365;
export const DEFAULT_DUE_DAYS = 30;

export const QUOTE_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", SENT: "Sent", ACCEPTED: "Accepted", REJECTED: "Rejected", EXPIRED: "Expired", CONVERTED: "Converted" };
export const quoteStatusLabel = (s: string) => (Object.prototype.hasOwnProperty.call(QUOTE_STATUS_LABEL, s) ? QUOTE_STATUS_LABEL[s] : s);

// ---- Numbering ------------------------------------------------------------------------------------------

export const quoteCounterKey = (year: number) => `QUO-${year}`;
export const formatQuoteNumber = (year: number, seq: number) => `QUO-${year}-${String(seq).padStart(4, "0")}`;

// ---- Dates ----------------------------------------------------------------------------------------------

export function addDaysISO(iso: string, days: number): string {
  return new Date(asUtc(iso).getTime() + days * DAY).toISOString().slice(0, 10);
}

// ---- Validation -----------------------------------------------------------------------------------------

export type QuoteForm = { clientId: string; currency: string; issueDate: string; validUntil: string; discount: string; terms: string; notes: string; rows: RawRow[] };
export type QuoteOk = { ok: true; clientId: string; currency: string; issueDate: string; validUntil: string; discountBps: number; terms: string | null; notes: string | null; lines: LineInput[]; totals: Totals };

export function validateQuotation(f: QuoteForm): QuoteOk | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!f.clientId) return bad("Choose a client.");
  if (!isCurrency(f.currency)) return bad(`Currency must be one of ${CURRENCIES.join(", ")}.`);
  if (!validDate(f.issueDate)) return bad("Enter the issue date.");
  if (!validDate(f.validUntil)) return bad("Enter the date the quotation is valid until.");
  const gap = (asUtc(f.validUntil).getTime() - asUtc(f.issueDate).getTime()) / DAY;
  if (gap < 0) return bad("The valid-until date cannot be before the issue date.");
  if (gap > MAX_VALID_DAYS) return bad(`The valid-until date is more than ${MAX_VALID_DAYS} days after the issue date.`);
  const disc = parsePercent(f.discount);
  if (!disc.ok) return bad("Discount must be a percentage from 0 to 100, with up to two decimals.");
  const terms = f.terms.trim();
  if (terms.length > MAX_TERMS) return bad(`Terms and conditions are limited to ${MAX_TERMS} characters.`);
  if (BAD_CHARS.test(terms)) return bad("Terms and conditions contain characters that are not allowed.");
  const notes = f.notes.trim();
  if (notes.length > MAX_NOTE) return bad(`Notes are limited to ${MAX_NOTE} characters.`);
  if (BAD_CHARS.test(notes)) return bad("Notes contain characters that are not allowed.");
  const ls = validateLines(f.rows, f.currency, disc.bps, "quotation");
  if (!ls.ok) return bad(ls.error);
  return { ok: true, clientId: f.clientId, currency: f.currency, issueDate: f.issueDate, validUntil: f.validUntil, discountBps: disc.bps, terms: terms || null, notes: notes || null, lines: ls.lines, totals: ls.totals };
}

// ---- Status ---------------------------------------------------------------------------------------------

/** Stored status, or "EXPIRED" for a SENT quotation past its valid-until date (valid through that day). */
export function displayQuoteStatus(status: string, validUntilISO: string, todayISO: string): string {
  return status === "SENT" && validUntilISO < todayISO ? "EXPIRED" : status;
}

export type QuoteAction = "send" | "accept" | "reject" | "convert";
export type QuoteLike = { status: string; validUntilISO: string };

export function availableQuoteActions(u: ExpenseViewer, q: QuoteLike, todayISO: string): QuoteAction[] {
  if (!canManageRecords(u)) return [];
  switch (q.status) {
    case "DRAFT": return ["send"];
    case "SENT": return q.validUntilISO < todayISO ? [] : ["accept", "reject"];
    case "ACCEPTED": return ["convert"];
    default: return [];
  }
}
export const canEditQuotation = (u: ExpenseViewer, q: { status: string }) => canManageRecords(u) && q.status === "DRAFT";

export type QuoteDecision =
  | { ok: true; to: "SENT" | "ACCEPTED" | "REJECTED"; comment: string | null }
  | { ok: false; code: "FORBIDDEN" | "BAD_STATE" | "INVALID"; message: string };

/** send / accept / reject. Converting is a separate step because it also creates an invoice (see validateConversion). */
export function decideQuotation(u: ExpenseViewer, q: QuoteLike, action: string, text: string, todayISO: string): QuoteDecision {
  const no = (code: "FORBIDDEN" | "BAD_STATE" | "INVALID", message: string): QuoteDecision => ({ ok: false, code, message });
  if (!canManageRecords(u)) return no("FORBIDDEN", "Only the head of Finance can change a quotation.");
  if (action !== "send" && action !== "accept" && action !== "reject") return no("INVALID", "Unknown action.");
  if (!availableQuoteActions(u, q, todayISO).includes(action)) return no("BAD_STATE", "That is not possible for a quotation in this state.");
  const t = text.trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t) || t.length > 1000) return no("INVALID", "The text is too long or contains characters that are not allowed.");
  if (action === "send") return { ok: true, to: "SENT", comment: null };
  if (action === "accept") return { ok: true, to: "ACCEPTED", comment: t || null };
  if (t.length < MIN_REASON) return no("INVALID", "Record why the client rejected it (a few words).");
  return { ok: true, to: "REJECTED", comment: t };
}

/** The invoice made from an accepted quotation needs a due date: today or later, at most a year out. */
export function validateConversion(todayISO: string, dueInput: string): { ok: true; dueDate: string } | { ok: false; error: string } {
  const d = dueInput.trim();
  if (!validDate(d)) return { ok: false, error: "Enter the invoice due date." };
  if (d < todayISO) return { ok: false, error: "The invoice due date cannot be in the past." };
  if (d > addDaysISO(todayISO, MAX_TERM_DAYS)) return { ok: false, error: `The invoice due date is more than ${MAX_TERM_DAYS} days away.` };
  return { ok: true, dueDate: d };
}

export type ConversionCheck = { ok: true } | { ok: false; message: string };
/** Whether an ACCEPTED quotation may be turned into an invoice right now. Pure so it can be tested without a database. */
export function canConvert(u: ExpenseViewer, q: QuoteLike, client: { status: string } | null, todayISO: string): ConversionCheck {
  if (!canManageRecords(u)) return { ok: false, message: "Only the head of Finance can change a quotation." };
  if (!availableQuoteActions(u, q, todayISO).includes("convert")) return { ok: false, message: "Only an accepted quotation can be converted, and only once." };
  if (!client || client.status !== "ACTIVE") return { ok: false, message: "The client is deactivated. Reactivate them under Clients, then convert." };
  return { ok: true };
}
