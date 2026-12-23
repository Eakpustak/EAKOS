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
import { QuoteStatusBadge } from "@/lib/quotation-ui";
import { SubmitButton } from "@/lib/submit-button";
import { addDaysISO, availableQuoteActions, canEditQuotation, DEFAULT_DUE_DAYS } from "@/lib/quotations";
import { canEditDealQuotation, canReadDealQuotation } from "@/lib/deal-links";
import { bpsToPercent, computeTotals, formatMoney, milliToQty } from "@/lib/sales-invoices";
import { actOnQuotation, convertQuotation } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quotation" };
const EVENT_LABEL: Record<string, string> = { create: "Created", send: "Sent to client", accept: "Accepted by client", reject: "Rejected by client", convert: "Converted to invoice" };
const iso = (d: Date) => d.toISOString().slice(0, 10);

export default async function QuotationDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const x = await db.quotation.findUnique({
    where: { id: params.id },
    include: {
      lead: { select: { id: true, ownerId: true, createdById: true, stage: true } },
      client: { select: { name: true, email: true, status: true } }, createdBy: { select: { displayName: true } },
      invoice: { select: { id: true, number: true } }, lines: { orderBy: { position: "asc" } },
      events: { orderBy: { createdAt: "asc" }, include: { actor: { select: { displayName: true } } } },
    },
  });
  // Finance and Operations heads read every quotation; a deal's owner or the Sales head reads the ones made for that deal.
  const financeRead = can(user, "finance.records.read");
  if (!financeRead && !(x && canReadDealQuotation(user, x.lead))) redirect("/");
  if (!x) redirect("/quotations?error=" + encodeURIComponent("That quotation is not available."));
  const today = todayStr();
  const actions = availableQuoteActions(user, { status: x.status, validUntilISO: iso(x.validUntil) }, today);
  const t = computeTotals(x.lines, x.discountBps);
  const m = (n: number) => formatMoney(n, x.currency);
  return (
    <Shell>
      <PageHeader title={x.number} crumbs={[financeRead || !x.lead ? { label: "Quotations", href: "/quotations" } : { label: "Deal", href: `/deals/${x.lead.id}` }, { label: x.number }]}
        actions={<span className="btn-row">
          {(canEditQuotation(user, x) || canEditDealQuotation(user, x, x.lead)) && <Link className="btn ghost" href={`/quotations/${x.id}/edit`}><Pencil className="ic" aria-hidden="true" />Edit draft</Link>}
          {/* Plain anchors: a PDF download must not be prefetched by the router. */}
          <a className="btn" href={`/api/quotations/${x.id}/pdf`}><Download className="ic" aria-hidden="true" />Download PDF</a>
          <Link className="btn ghost" href={`/quotations/${x.id}/print`}><Printer className="ic" aria-hidden="true" />Print view</Link>
        </span>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          <section className="card"><div className="card-body">
            <dl className="props">
              <div><dt>Status</dt><dd><QuoteStatusBadge status={x.status} validUntil={x.validUntil} today={today} /></dd></div>
              <div><dt>Client</dt><dd>{x.client.name}{x.client.email && <span className="muted"> · {x.client.email}</span>}</dd></div>
              <div><dt>Issued</dt><dd className="num">{fmtDate(x.issueDate)}</dd></div>
              <div><dt>Valid until</dt><dd className="num">{fmtDate(x.validUntil)}</dd></div>
              <div><dt>Created by</dt><dd>{x.createdBy.displayName}</dd></div>
              {x.invoice && financeRead && <div><dt>Invoice</dt><dd><Link href={`/sales-invoices/${x.invoice.id}`}>{x.invoice.number}</Link></dd></div>}
            </dl>
            {x.terms && <p className="pre-line"><b>Terms</b><br />{x.terms}</p>}
            {x.notes && <p className="pre-line"><b>Notes</b><br />{x.notes}</p>}
          </div></section>
          <section className="table-wrap"><div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax</th><th>Amount</th></tr></thead>
              <tbody>
                {x.lines.map((l, i) => (
                  <tr key={l.id}>
                    <td className="primary">{l.description}</td><td data-label="Qty" className="num">{milliToQty(l.quantityMilli)}</td><td data-label="Unit price" className="num">{m(l.unitPriceMinor)}</td>
                    <td data-label="Tax" className="num">{l.taxBps ? `${bpsToPercent(l.taxBps)}%` : "—"}</td><td data-label="Amount" className="num">{m(t.lines[i].netMinor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={4}>Subtotal</td><td className="num">{m(x.subtotalMinor)}</td></tr>
                {x.discountMinor > 0 && <tr><td colSpan={4}>Discount ({bpsToPercent(x.discountBps)}%)</td><td className="num">−{m(x.discountMinor)}</td></tr>}
                <tr><td colSpan={4}>Tax</td><td className="num">{m(x.taxMinor)}</td></tr>
                <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{m(x.totalMinor)}</b></td></tr>
              </tfoot>
            </table>
          </div></section>
        </div>
        <div className="stack">
          {actions.length > 0 && (
            <section className="card"><div className="card-body">
              <h2>Actions</h2>
              {actions.includes("send") && (
                <form action={actOnQuotation} className="stack"><input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="send" />
                  <p className="muted">Sending locks the quotation. Nothing is emailed: download the PDF and send it yourself.</p>
                  <div className="btn-row"><SubmitButton>Mark as sent</SubmitButton></div></form>
              )}
              {actions.includes("accept") && (
                <form action={actOnQuotation} className="stack"><input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="accept" />
                  <Field id="acc-note" label="Note (optional)"><input id="acc-note" name="text" maxLength={500} /></Field>
                  <div className="btn-row"><SubmitButton>Client accepted</SubmitButton></div></form>
              )}
              {actions.includes("reject") && (
                <form action={actOnQuotation} className="stack"><input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="reject" />
                  <Field id="rej-note" label="Why was it rejected?" required><input id="rej-note" name="text" required minLength={3} maxLength={500} /></Field>
                  <ConfirmSubmit label="Client rejected" title="Mark as rejected?" message="A rejected quotation cannot be reopened." confirmLabel="Mark rejected" danger /></form>
              )}
              {actions.includes("convert") && (
                <form action={convertQuotation} className="stack"><input type="hidden" name="quotationId" value={x.id} />
                  <Field id="due" label="Invoice due date" required hint="A draft invoice is created with the same lines and totals."><input id="due" name="dueDate" type="date" required min={today} defaultValue={addDaysISO(today, DEFAULT_DUE_DAYS)} /></Field>
                  <div className="btn-row"><SubmitButton>Convert to invoice</SubmitButton></div></form>
              )}
            </div></section>
          )}
          <section className="card"><div className="card-body">
            <h2>History</h2>
            <ul className="list">
              {x.events.map((e) => (
                <li key={e.id}><div className="grow"><b>{EVENT_LABEL[e.action] ?? e.action}</b><span className="sub-line muted">{e.actor.displayName} · {fmtDateTime(e.createdAt)}{e.comment ? ` · ${e.comment}` : ""}</span></div></li>
              ))}
              {x.events.length === 0 && <li className="muted">No activity yet.</li>}
            </ul>
          </div></section>
        </div>
      </div>
    </Shell>
  );
}
