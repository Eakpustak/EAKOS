import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, Pencil, Printer } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDate, fmtDateTime, todayStr } from "@/lib/tasks";
import { SalesStatusBadge } from "@/lib/sales-invoice-ui";
import { SubmitButton } from "@/lib/submit-button";
import { availableInvoiceActions, bpsToPercent, canEditInvoice, computeTotals, formatMoney, milliToQty, outstandingMinor } from "@/lib/sales-invoices";
import { actOnInvoice, sendInvoiceReminder } from "../actions";
import { STAGE_LABEL, isRemindable } from "@/lib/invoice-reminders";

import { gstTaxRows, stateLabel, type GstMode } from "@/lib/gst";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sales invoice" };
const EVENT_LABEL: Record<string, string> = { send: "Sent to client", pay: "Payment recorded", cancel: "Cancelled" };

export default async function SalesInvoiceDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const x = await db.salesInvoice.findUnique({
    where: { id: params.id },
    include: {
      client: { select: { name: true, email: true, phone: true, address: true } },
      createdBy: { select: { displayName: true } }, quotation: { select: { id: true, number: true } },
      lines: { orderBy: { position: "asc" } },
      events: { orderBy: { createdAt: "asc" }, include: { actor: { select: { displayName: true } } } },
      reminders: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!x) redirect("/sales-invoices?error=" + encodeURIComponent("That invoice is not available."));
  const today = todayStr();
  const actions = availableInvoiceActions(user, x);
  const t = computeTotals(x.lines, x.discountBps);
  const gst = (x.gstMode === "INTRA" || x.gstMode === "INTER" ? x.gstMode : null) as GstMode | null;
  const m = (n: number) => formatMoney(n, x.currency);
  const remindable = isRemindable(x);
  return (
    <Shell>
      <PageHeader title={x.number} crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: x.number }]}
        actions={<span className="btn-row">
          {canEditInvoice(user, x) && <Link className="btn ghost" href={`/sales-invoices/${x.id}/edit`}><Pencil className="ic" aria-hidden="true" />Edit draft</Link>}
          {/* Plain anchors: a PDF download must not be prefetched by the router. */}
          <a className="btn" href={`/api/sales-invoices/${x.id}/pdf`}><Download className="ic" aria-hidden="true" />Download PDF</a>
          <Link className="btn ghost" href={`/sales-invoices/${x.id}/print`}><Printer className="ic" aria-hidden="true" />Print view</Link>
        </span>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          <section className="card"><div className="card-body">
            <dl className="props">
              <div><dt>Status</dt><dd><SalesStatusBadge status={x.status} dueDate={x.dueDate} today={today} /></dd></div>
              <div><dt>Client</dt><dd>{x.client.name}{x.client.email && <span className="muted"> · {x.client.email}</span>}</dd></div>
              <div><dt>Issued</dt><dd className="num">{fmtDate(x.issueDate)}</dd></div>
              <div><dt>Due</dt><dd className="num">{fmtDate(x.dueDate)}</dd></div>
              <div><dt>Created by</dt><dd>{x.createdBy.displayName}</dd></div>
              {gst && <div><dt>GST</dt><dd>{gst === "INTRA" ? "Within the state (CGST + SGST)" : "Between states (IGST)"} · place of supply {x.placeOfSupply ? stateLabel(x.placeOfSupply) : "—"}{x.buyerGstin ? ` · client GSTIN ${x.buyerGstin}` : " · unregistered client"}</dd></div>}
              {x.quotation && <div><dt>From quotation</dt><dd><Link href={`/quotations/${x.quotation.id}`}>{x.quotation.number}</Link></dd></div>}
            </dl>
            {x.notes && <p className="pre-line"><b>Notes</b><br />{x.notes}</p>}
          </div></section>
          <section className="table-wrap"><div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax</th><th>Amount</th></tr></thead>
              <tbody>
                {x.lines.map((l, i) => (
                  <tr key={l.id}>
                    <td className="primary">{l.description}{l.hsnSac && <span className="sub-line muted">{l.hsnSac.startsWith("99") ? "SAC" : "HSN"} {l.hsnSac}</span>}</td><td data-label="Qty" className="num">{milliToQty(l.quantityMilli)}</td><td data-label="Unit price" className="num">{m(l.unitPriceMinor)}</td>
                    <td data-label="Tax" className="num">{l.taxBps ? `${bpsToPercent(l.taxBps)}%` : "—"}</td><td data-label="Amount" className="num">{m(t.lines[i].netMinor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={4}>Subtotal</td><td className="num">{m(x.subtotalMinor)}</td></tr>
                {x.discountMinor > 0 && <tr><td colSpan={4}>Discount ({bpsToPercent(x.discountBps)}%)</td><td className="num">−{m(x.discountMinor)}</td></tr>}
                {gst ? gstTaxRows(gst, x.lines, t.lines).map((r) => <tr key={r.label}><td colSpan={4}>{r.label}</td><td className="num">{m(r.minor)}</td></tr>) : <tr><td colSpan={4}>Tax</td><td className="num">{m(x.taxMinor)}</td></tr>}
                <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{m(x.totalMinor)}</b></td></tr>
                <tr><td colSpan={4}>Paid</td><td className="num">{m(x.paidMinor)}</td></tr>
                <tr><td colSpan={4}><b>Balance due</b></td><td className="num"><b>{m(outstandingMinor(x))}</b></td></tr>
              </tfoot>
            </table>
          </div></section>
        </div>
        <div className="stack">
          {actions.length > 0 && (
            <section className="card"><div className="card-body">
              <h2>Actions</h2>
              {actions.includes("send") && (
                <form action={actOnInvoice} className="stack"><input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="send" />
                  <p className="muted">Sending locks the invoice. Nothing is emailed: download the PDF and send it yourself.</p>
                  <div className="btn-row"><SubmitButton>Mark as sent</SubmitButton></div></form>
              )}
              {actions.includes("pay") && (
                <form action={actOnInvoice} className="stack"><input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="pay" />
                  <Field id="amount" label={`Amount received (${x.currency})`} required><input id="amount" name="amount" inputMode="decimal" required placeholder="0.00" /></Field>
                  <Field id="pay-ref" label="Payment reference" required hint="For example a transfer or cheque number."><input id="pay-ref" name="text" required minLength={3} maxLength={200} /></Field>
                  <div className="btn-row"><SubmitButton>Record payment</SubmitButton></div></form>
              )}
              {actions.includes("cancel") && (
                <form action={actOnInvoice} className="stack"><input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="cancel" />
                  <Field id="cancel-reason" label={x.status === "SENT" ? "Reason for cancelling" : "Reason (optional)"} required={x.status === "SENT"}><input id="cancel-reason" name="text" maxLength={500} required={x.status === "SENT"} /></Field>
                  <ConfirmSubmit label="Cancel invoice" title="Cancel this invoice?" message="A cancelled invoice cannot be reopened." confirmLabel="Cancel invoice" danger /></form>
              )}
            </div></section>
          )}
          {(remindable || x.reminders.length > 0) && (
            <section className="card"><div className="card-body">
              <h2>Payment reminders</h2>
              <ul className="list">
                {x.reminders.map((r) => (
                  <li key={r.id}><div className="grow"><b>{STAGE_LABEL(r.stage)}</b>
                    <span className="sub-line muted">{r.channel === "email" ? `Email to ${r.sentTo ?? "client"}` : "Notice to Finance"} · {fmtDateTime(r.createdAt)}
                      {r.status === "FAILED" ? ` · not delivered: ${r.error ?? "unknown error"}` : r.status === "SENDING" ? " · sending" : ""}</span></div></li>
                ))}
                {x.reminders.length === 0 && <li className="muted">None yet.</li>}
              </ul>
              {remindable && can(user, "finance.records.manage") && (
                x.client.email
                  ? <form action={sendInvoiceReminder} className="btn-row"><input type="hidden" name="invoiceId" value={x.id} /><SubmitButton className="ghost">Email a reminder to {x.client.email}</SubmitButton></form>
                  : <p className="muted">Add an email address to the client to send reminders.</p>
              )}
            </div></section>
          )}
          <section className="card"><div className="card-body">
            <h2>History</h2>
            <ul className="list">
              {x.events.map((e) => (
                <li key={e.id}><div className="grow"><b>{EVENT_LABEL[e.action] ?? e.action}{e.amountMinor ? ` · ${m(e.amountMinor)}` : ""}</b>
                  <span className="sub-line muted">{e.actor.displayName} · {fmtDateTime(e.createdAt)}{e.comment ? ` · ${e.comment}` : ""}</span></div></li>
              ))}
              {x.events.length === 0 && <li className="muted">No activity yet.</li>}
            </ul>
          </div></section>
        </div>
      </div>
    </Shell>
  );
}
