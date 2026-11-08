import Link from "next/link";
import { redirect } from "next/navigation";
import { Pencil, Printer } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDate, fmtDateTime, todayStr } from "@/lib/tasks";
import { bpsToPercent, computeTotals, formatMoney, milliToQty } from "@/lib/sales-invoices";
import { DEFAULT_DUE_DAYS, addDaysISO, availableQuoteActions, canEditQuotation, canViewQuotes } from "@/lib/quotations";
import { QuoteStatusBadge } from "@/lib/quotation-ui";
import { SubmitButton } from "@/lib/submit-button";
import { actOnQuotation, convertQuotation } from "../actions";

export const dynamic = "force-dynamic";
const EVENT: Record<string, string> = { create: "Draft created", edit: "Draft edited", send: "Marked as sent", accept: "Accepted by the client", reject: "Rejected by the client", convert: "Converted to an invoice" };

export default async function QuotationDetail({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!canViewQuotes(user)) redirect("/");
  const x = await db.quotation.findUnique({
    where: { id: params.id },
    include: {
      client: { select: { name: true, email: true, address: true, taxId: true } },
      lines: { orderBy: { position: "asc" } },
      events: { orderBy: { createdAt: "asc" }, include: { actor: { select: { displayName: true } } } },
      invoice: { select: { id: true, number: true } },
    },
  });
  if (!x) redirect("/quotations");
  const today = todayStr();
  const actions = availableQuoteActions(user, { status: x.status, validUntilISO: x.validUntil.toISOString().slice(0, 10) }, today);
  const t = computeTotals(x.lines, x.discountBps);
  const m = (n: number) => formatMoney(n, x.currency);
  return (
    <Shell>
      <PageHeader title={x.number} crumbs={[{ label: "Sales quotations", href: "/quotations" }, { label: x.number }]} description={`${x.client.name} · ${m(x.totalMinor)}`}
        actions={<>
          {canEditQuotation(user, x) && <Link className="btn quiet" href={`/quotations/${x.id}/edit`}><Pencil className="ic" aria-hidden="true" />Edit draft</Link>}
          <Link className="btn quiet" href={`/quotations/${x.id}/print`}><Printer className="ic" aria-hidden="true" />Print / PDF</Link>
        </>}>
        <div className="meta-row"><QuoteStatusBadge status={x.status} validUntil={x.validUntil} today={today} /></div>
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
                </tfoot>
              </table>
            </div>
          </section>
          {x.terms && (
            <section className="card" aria-labelledby="t-h">
              <div className="card-head"><h2 id="t-h">Terms and conditions</h2></div>
              <div className="card-body"><p style={{ whiteSpace: "pre-line" }}>{x.terms}</p></div>
            </section>
          )}
          <section className="card" aria-labelledby="h-h">
            <div className="card-head"><h2 id="h-h">History</h2></div>
            <div className="card-body">
              <ol className="timeline">
                {x.events.map((ev) => (
                  <li key={ev.id}>
                    <b>{EVENT[ev.action] ?? ev.action}</b> by {ev.actor.displayName} · <span className="num">{fmtDateTime(ev.createdAt)}</span>
                    {ev.comment && <div className="muted">“{ev.comment}”</div>}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>
        <aside className="stack" aria-label="Quotation details and actions">
          {actions.length > 0 && (
            <section className="card" aria-labelledby="a-h">
              <div className="card-head"><h2 id="a-h">Update</h2></div>
              <div className="card-body">
                {actions.includes("send") && (
                  <form action={actOnQuotation} className="action-block">
                    <input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="send" />
                    <p className="muted">Records that the quotation was sent to the client. The draft can no longer be edited.</p>
                    <SubmitButton>Mark as sent</SubmitButton>
                  </form>
                )}
                {actions.includes("accept") && (
                  <form action={actOnQuotation} className="action-block">
                    <input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="accept" />
                    <Field id="accept-note" label="Note (optional)" hint="For example how the client confirmed."><input id="accept-note" name="text" maxLength={1000} autoComplete="off" /></Field>
                    <SubmitButton>Mark as accepted</SubmitButton>
                  </form>
                )}
                {actions.includes("reject") && (
                  <form action={actOnQuotation} className="action-block">
                    <input type="hidden" name="quotationId" value={x.id} /><input type="hidden" name="action" value="reject" />
                    <Field id="reject-why" label="Reason" required><input id="reject-why" name="text" maxLength={1000} autoComplete="off" required /></Field>
                    <SubmitButton>Mark as rejected</SubmitButton>
                  </form>
                )}
                {actions.includes("convert") && (
                  <form action={convertQuotation} className="action-block">
                    <input type="hidden" name="quotationId" value={x.id} />
                    <p className="muted">Creates a draft invoice with the same client, lines and discount. You review and send it from Sales invoices.</p>
                    <Field id="dueDate" label="Invoice due date" required hint="The invoice is dated today."><input id="dueDate" name="dueDate" type="date" required defaultValue={addDaysISO(today, DEFAULT_DUE_DAYS)} min={today} /></Field>
                    <SubmitButton>Convert to invoice</SubmitButton>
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
                <div><dt>Valid until</dt><dd className="num">{fmtDate(x.validUntil)}</dd></div>
                {x.sentAt && <div><dt>Sent</dt><dd className="num">{fmtDateTime(x.sentAt)}</dd></div>}
                {x.decidedAt && <div><dt>Decided</dt><dd className="num">{fmtDateTime(x.decidedAt)}</dd></div>}
                {x.invoice && <div><dt>Invoice</dt><dd><Link href={`/sales-invoices/${x.invoice.id}`}>{x.invoice.number}</Link></dd></div>}
                {x.notes && <div><dt>Internal notes</dt><dd>{x.notes}</dd></div>}
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
