/**
 * V3 slice 1.5: where a deal stands financially, derived on read from its invoices. Never stored, so it cannot drift from the invoices.
 * Pure: no database, no session, no clock. Amounts are integer minor units; currencies are never added together (each is judged on its own).
 *
 *  - none:           no invoice yet, or only drafts and cancelled invoices (nothing has been sent to the client);
 *  - invoiced:       at least one invoice is sent and nothing has been received;
 *  - partially_paid: something has been received but part is still owed;
 *  - paid:           every sent invoice is fully paid.
 * Drafts and cancelled invoices are ignored: a draft was never issued and a cancelled one is not owed.
 */
export type DealInvoice = { status: string; currency: string; totalMinor: number; paidMinor: number };
export type FinancialStatus = "none" | "invoiced" | "partially_paid" | "paid";

export const FINANCIAL_LABEL: Record<FinancialStatus, string> = {
  none: "Not invoiced", invoiced: "Invoiced", partially_paid: "Partially paid", paid: "Paid",
};

const ISSUED = ["SENT", "PARTIALLY_PAID", "PAID"];

export function financialStatus(invoices: readonly DealInvoice[]): FinancialStatus {
  const totals = dealTotals(invoices);
  if (totals.length === 0) return "none";
  // Judged per currency, never across them: 100 USD paid does not settle 100 EUR owed.
  if (totals.every((t) => t.outstandingMinor === 0)) return "paid";
  return totals.some((t) => t.paidMinor > 0) ? "partially_paid" : "invoiced";
}

/** Billed, received and outstanding per currency, for the deal's Financials tab. Issued invoices only. */
export function dealTotals(invoices: readonly DealInvoice[]): { currency: string; billedMinor: number; paidMinor: number; outstandingMinor: number }[] {
  const by = new Map<string, { currency: string; billedMinor: number; paidMinor: number; outstandingMinor: number }>();
  for (const i of invoices) {
    if (!ISSUED.includes(i.status)) continue;
    const t = by.get(i.currency) ?? { currency: i.currency, billedMinor: 0, paidMinor: 0, outstandingMinor: 0 };
    const paid = Math.min(Math.max(0, i.paidMinor), i.totalMinor);
    t.billedMinor += i.totalMinor; t.paidMinor += paid; t.outstandingMinor += i.totalMinor - paid;
    by.set(i.currency, t);
  }
  return [...by.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}
