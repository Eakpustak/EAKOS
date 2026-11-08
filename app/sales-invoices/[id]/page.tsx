import Link from "next/link";
import { redirect } from "next/navigation";
import { Pencil, Printer } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDate, fmtDateTime, todayStr } from "@/lib/tasks";
import { availableInvoiceActions, bpsToPercent, canEditInvoice, canViewSales, computeTotals, formatMoney, milliToQty, outstandingMinor } from "@/lib/sales-invoices";
import { SalesStatusBadge } from "@/lib/sales-invoice-ui";
import { SubmitButton } from "@/lib/submit-button";
import { actOnInvoice } from "../actions";

export const dynamic = "force-dynamic";
const EVENT: Record<string, string> = { create: "Draft created", edit: "Draft edited", send: "Marked as sent", pay: "Payment recorded", cancel: "Cancelled" };

export default async function SalesInvoiceDetail({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!canViewSales(user)) redirect("/");
  const x = await db.salesInvoice.findUnique({
    where: { id: params.id },
    include: {
      client: { select: { name: true, email: true, address: true, taxId: true } },
      lines: { orderBy: { position: "asc" } },
      events: { orderBy: { createdAt: "asc" }, include: { actor: { select: { displayName: true } } } },
      quotation: { select: { id: true, number: true } },
    },
  });
  if (!x) redirect("/sales-invoices");
  const actions = availableInvoiceActions(user, x);
  const t = computeTotals(x.lines, x.discountBps);
  const m = (n: number) => formatMoney(n, x.currency);
  const today = todayStr();
  return (
    <Shell>
      <PageHeader title={x.number} crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: x.number }]} description={`${x.client.name} · ${m(x.totalMinor)}`}
        actions={<>
          {canEditInvoice(user, x) && <Link className="btn quiet" href={`/sales-invoices/${x.id}/edit`}><Pencil className="ic" aria-hidden="true" />Edit draft</Link>}
          <Link className="btn quiet" href={`/sales-invoices/${x.id}/print`}><Printer className="ic" aria-hidden="true" />Print / PDF</Link>
        </>}>
        <div className="meta-row"><SalesStatusBadge status={x.status} dueDate={x.dueDate} today={today} /></div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="l-h">
            <div className="card-head"><h2 id="l-h">Line items</h2></div>
            <div className="table-scroll">
              <table>
                <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax</th><th>Amount</th></tr></thead>
                <tbody>
                  {x.lines.map((l, i) => (
                    <tr key={l.id}>
                      <td>{l.description}</td><td className="num">{milliToQty(l.quantityMilli)}</td><td className="num">{m(l.unitPriceMinor)}</td>
                      <td className="num">{l.taxBps ? `${bpsToPercent(l.taxBps)}%` : "—"}</td><td className="num">{m(t.lines[i].netMinor)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={4}>Subtotal</td><td className="num">{m(x.subtotalMinor)}</td></tr>
                  {x.discountMinor > 0 && <tr><td colSpan={4}>Discount ({bpsToPercent(x.discountBps)}%)</td><td className="num">−{m(x.discountMinor)}</td></tr>}
                  <tr><td colSpan={4}>Tax</td><td className="num">{m(x.taxMinor)}</td></tr>
                  <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{m(x.totalMinor)}</b></td></tr>
                  <tr><td colSpan={4}>Paid</td><td className="num">{m(x.paidMinor)}</td></tr>
                  <tr><td colSpan={4}><b>Outstanding</b></td><td className="num"><b>{m(outstandingMinor(x))}</b></td></tr>
                </tfoot>
              </table>
            </div>
          </section>
          <section className="card" aria-labelledby="h-h">
            <div className="card-head"><h2 id="h-h">History</h2></div>
            <div className="card-body">
              <ol className="timeline">
                {x.events.map((ev) => (
                  <li key={ev.id}>
                    <b>{EVENT[ev.action] ?? ev.action}</b>{ev.amountMinor ? ` · ${m(ev.amountMinor)}` : ""} by {ev.actor.displayName} · <span className="num">{fmtDateTime(ev.createdAt)}</span>
                    {ev.comment && <div className="muted">“{ev.comment}”</div>}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>
        <aside className="stack" aria-label="Invoice details and actions">
          {actions.length > 0 && (
            <section className="card" aria-labelledby="a-h">
              <div className="card-head"><h2 id="a-h">Update</h2></div>
              <div className="card-body">
                {actions.includes("send") && (
                  <form action={actOnInvoice} className="action-block">
                    <input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="send" />
                    <p className="muted">Records that the invoice was sent. The draft can no longer be edited.</p>
                    <SubmitButton>Mark as sent</SubmitButton>
                  </form>
                )}
                {actions.includes("pay") && (
                  <form action={actOnInvoice} className="action-block">
                    <input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="pay" />
                    <Field id="amount" label="Amount received" required hint={`Up to ${m(outstandingMinor(x))}.`}><input id="amount" name="amount" inputMode="decimal" autoComplete="off" required /></Field>
                    <Field id="pay-ref" label="Payment reference" required><input id="pay-ref" name="text" maxLength={1000} autoComplete="off" required /></Field>
                    <SubmitButton>Record payment</SubmitButton>
                  </form>
                )}
                {actions.includes("cancel") && (
                  <form action={actOnInvoice} className="action-block">
                    <input type="hidden" name="invoiceId" value={x.id} /><input type="hidden" name="action" value="cancel" />
                    <Field id="cancel-why" label={x.status === "DRAFT" ? "Reason (optional)" : "Reason"} required={x.status !== "DRAFT"}><input id="cancel-why" name="text" maxLength={1000} autoComplete="off" required={x.status !== "DRAFT"} /></Field>
                    <ConfirmSubmit danger label="Cancel invoice" title="Cancel this invoice?" message="It stays on record as cancelled and cannot be reopened." confirmLabel="Cancel invoice" />
                  </form>
                )}
              </div>
            </section>
          )}
          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Client</dt><dd>{x.client.name}</dd></div>
                {x.client.taxId && <div><dt>Client tax no.</dt><dd>{x.client.taxId}</dd></div>}
                <div><dt>Issued</dt><dd className="num">{fmtDate(x.issueDate)}</dd></div>
                <div><dt>Due</dt><dd className="num">{fmtDate(x.dueDate)}</dd></div>
                {x.quotation && <div><dt>From quotation</dt><dd><Link href={`/quotations/${x.quotation.id}`}>{x.quotation.number}</Link></dd></div>}
                {x.sentAt && <div><dt>Sent</dt><dd className="num">{fmtDateTime(x.sentAt)}</dd></div>}
                {x.notes && <div><dt>Notes</dt><dd>{x.notes}</dd></div>}
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
