import Link from "next/link";
import { FileText } from "lucide-react";
import { Field } from "./ui";
import { EmptyState } from "./ui";
import { CURRENCIES } from "./expenses";
import { LINE_SLOTS, MAX_DESC, displayStatus, formatMoney, statusLabel } from "./sales-invoices";
import { fmtDate } from "./tasks";

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function SalesStatusBadge({ status, dueDate, today }: { status: string; dueDate: Date; today: string }) {
  const s = displayStatus(status, iso(dueDate), today);
  const cls = s === "OVERDUE" ? "lv-rejected" : s === "PAID" ? "lv-approved" : s === "CANCELLED" ? "lv-cancelled" : "lv-pending";
  return <span className={`badge ${cls}`}>{statusLabel(s)}</span>;
}

type Row = { id: string; number: string; totalMinor: number; paidMinor: number; currency: string; issueDate: Date; dueDate: Date; status: string; client: { name: string } };
export function SalesTable({ rows, today, empty, emptyAction }: { rows: Row[]; today: string; empty: string; emptyAction?: React.ReactNode }) {
  if (rows.length === 0) return <div className="table-wrap"><EmptyState icon={FileText} title="Nothing here" action={emptyAction}>{empty}</EmptyState></div>;
  return (
    <div className="table-wrap"><div className="table-scroll">
      <table className="responsive">
        <thead><tr><th>Number</th><th>Client</th><th>Total</th><th>Paid</th><th>Issued</th><th>Due</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.id}>
              <td className="primary"><Link className="row-link" href={`/sales-invoices/${x.id}`}>{x.number}</Link></td>
              <td data-label="Client">{x.client.name}</td>
              <td data-label="Total" className="num">{formatMoney(x.totalMinor, x.currency)}</td>
              <td data-label="Paid" className="num">{formatMoney(x.paidMinor, x.currency)}</td>
              <td data-label="Issued" className="num">{fmtDate(x.issueDate)}</td>
              <td data-label="Due" className="num">{fmtDate(x.dueDate)}</td>
              <td data-label="Status"><SalesStatusBadge status={x.status} dueDate={x.dueDate} today={today} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  );
}

export type FormValues = Partial<Record<string, string>>;

/** The ten line-item slots, shared by the invoice and quotation forms. Plain HTML; untouched rows are ignored on save. */
export function LineFields({ v }: { v: FormValues }) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: "1.25rem 0 0" }}>
      <legend style={{ fontWeight: 600, marginBottom: ".5rem" }}>Line items</legend>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Description</th><th>HSN/SAC</th><th>Qty</th><th>Unit price</th><th>Tax %</th></tr></thead>
          <tbody>
            {Array.from({ length: LINE_SLOTS }, (_, i) => (
              <tr key={i}>
                <td><input name={`d${i}`} aria-label={`Line ${i + 1} description`} maxLength={MAX_DESC} defaultValue={v[`d${i}`] ?? ""} /></td>
                <td><input name={`h${i}`} aria-label={`Line ${i + 1} HSN or SAC code`} inputMode="numeric" size={8} maxLength={8} defaultValue={v[`h${i}`] ?? ""} /></td>
                <td><input name={`q${i}`} aria-label={`Line ${i + 1} quantity`} inputMode="decimal" size={6} defaultValue={v[`q${i}`] ?? ""} /></td>
                <td><input name={`p${i}`} aria-label={`Line ${i + 1} unit price`} inputMode="decimal" size={10} defaultValue={v[`p${i}`] ?? ""} /></td>
                <td><input name={`t${i}`} aria-label={`Line ${i + 1} tax percent`} inputMode="decimal" size={5} defaultValue={v[`t${i}`] ?? ""} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Leave unused rows empty. Totals are calculated when you save. HSN/SAC is needed on taxed lines when GST is turned on.</p>
    </fieldset>
  );
}

/** The invoice form. Plain HTML, no client script: ten line slots, untouched ones are ignored. Values come back via the URL after an error. */
export function InvoiceFields({ v, clients, today }: { v: FormValues; clients: { id: string; name: string }[]; today: string }) {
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
        <Field id="dueDate" label="Due date" required>
          <input id="dueDate" name="dueDate" type="date" required defaultValue={v.dueDate ?? ""} />
        </Field>
        <Field id="discount" label="Discount (%)" hint="Applied to every line before tax. Leave blank for none.">
          <input id="discount" name="discount" type="text" inputMode="decimal" autoComplete="off" defaultValue={v.discount ?? ""} />
        </Field>
      </div>
      <LineFields v={v} />
      <div className="full mt-4">
        <Field id="notes" label="Notes" hint="Shown on the invoice record. No bank or card details.">
          <textarea id="notes" name="notes" rows={3} maxLength={1000} defaultValue={v.notes ?? ""} />
        </Field>
      </div>
    </>
  );
}
