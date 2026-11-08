import Link from "next/link";
import { FileText } from "lucide-react";
import { EmptyState, Field } from "./ui";
import { CURRENCIES } from "./expenses";
import { MAX_TERMS, displayQuoteStatus, quoteStatusLabel } from "./quotations";
import { formatMoney } from "./sales-invoices";
import { LineFields, type FormValues } from "./sales-invoice-ui";
import { fmtDate } from "./tasks";

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function QuoteStatusBadge({ status, validUntil, today }: { status: string; validUntil: Date; today: string }) {
  const s = displayQuoteStatus(status, iso(validUntil), today);
  const cls = s === "ACCEPTED" || s === "CONVERTED" ? "lv-approved" : s === "REJECTED" ? "lv-rejected" : s === "EXPIRED" ? "lv-cancelled" : "lv-pending";
  return <span className={`badge ${cls}`}>{quoteStatusLabel(s)}</span>;
}

type Row = { id: string; number: string; totalMinor: number; currency: string; issueDate: Date; validUntil: Date; status: string; client: { name: string } };
export function QuoteTable({ rows, today, empty }: { rows: Row[]; today: string; empty: string }) {
  if (rows.length === 0) return <div className="table-wrap"><EmptyState icon={FileText} title="Nothing here">{empty}</EmptyState></div>;
  return (
    <div className="table-wrap"><div className="table-scroll">
      <table className="responsive">
        <thead><tr><th>Number</th><th>Client</th><th>Total</th><th>Issued</th><th>Valid until</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.id}>
              <td className="primary"><Link className="row-link" href={`/quotations/${x.id}`}>{x.number}</Link></td>
              <td data-label="Client">{x.client.name}</td>
              <td data-label="Total" className="num">{formatMoney(x.totalMinor, x.currency)}</td>
              <td data-label="Issued" className="num">{fmtDate(x.issueDate)}</td>
              <td data-label="Valid until" className="num">{fmtDate(x.validUntil)}</td>
              <td data-label="Status"><QuoteStatusBadge status={x.status} validUntil={x.validUntil} today={today} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  );
}

/** The quotation form. Plain HTML, no client script. Values come back via the URL after an error (same as the invoice form). */
export function QuoteFields({ v, clients, today, defaultValidUntil }: { v: FormValues; clients: { id: string; name: string }[]; today: string; defaultValidUntil: string }) {
  return (
    <>
      <div className="form-grid">
        <Field id="clientId" label="Client" required hint="Active clients only. Add one under Clients.">
          <select id="clientId" name="clientId" required defaultValue={v.clientId ?? ""}>
            <option value="" disabled>Choose a client…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field id="currency" label="Currency" required>
          <select id="currency" name="currency" required defaultValue={v.currency ?? "INR"}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field id="issueDate" label="Issue date" required>
          <input id="issueDate" name="issueDate" type="date" required defaultValue={v.issueDate ?? today} />
        </Field>
        <Field id="validUntil" label="Valid until" required hint="After this date the quotation can no longer be accepted.">
          <input id="validUntil" name="validUntil" type="date" required defaultValue={v.validUntil ?? defaultValidUntil} />
        </Field>
        <Field id="discount" label="Discount (%)" hint="Applied to every line before tax. Leave blank for none.">
          <input id="discount" name="discount" type="text" inputMode="decimal" autoComplete="off" defaultValue={v.discount ?? ""} />
        </Field>
      </div>
      <LineFields v={v} />
      <div className="full" style={{ marginTop: "1rem" }}>
        <Field id="terms" label="Terms and conditions" hint={`Shown on the printed quotation. Plain text, up to ${MAX_TERMS} characters.`}>
          <textarea id="terms" name="terms" rows={5} maxLength={MAX_TERMS} defaultValue={v.terms ?? ""} />
        </Field>
      </div>
      <div className="full" style={{ marginTop: "1rem" }}>
        <Field id="notes" label="Internal notes" hint="Not printed. No bank or card details.">
          <textarea id="notes" name="notes" rows={3} maxLength={1000} defaultValue={v.notes ?? ""} />
        </Field>
      </div>
    </>
  );
}
