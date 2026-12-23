import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, todayStr } from "@/lib/tasks";
import { bpsToPercent, computeTotals, formatMoney, milliToQty } from "@/lib/sales-invoices";
import { displayQuoteStatus, quoteStatusLabel } from "@/lib/quotations";
import { canReadDealQuotation } from "@/lib/deal-links";
import { PrintButton } from "@/lib/print-button";
import { loadTemplate } from "@/lib/doc-template-store";
import { DocFooter, Letterhead } from "@/lib/doc-template-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quotation" };

/** Print view: a clean A4 page for the browser's print dialog. The downloadable PDF is built on the server (`/api/quotations/[id]/pdf`) and mirrors this page. */
export default async function PrintQuotation(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const x = await db.quotation.findUnique({
    where: { id: params.id },
    include: {
      lead: { select: { ownerId: true, createdById: true, stage: true } }, client: { select: { name: true, email: true, phone: true, address: true, taxId: true } }, lines: { orderBy: { position: "asc" } } },
  });
  if (!can(user, "finance.records.read") && !(x && canReadDealQuotation(user, x.lead))) redirect("/");
  if (!x) redirect("/quotations");
  await db.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.print", resourceType: "quotation", resourceId: x.id, outcome: "success" } });
  const t = computeTotals(x.lines, x.discountBps);
  const m = (n: number) => formatMoney(n, x.currency);
  const tpl = await loadTemplate();
  const shown = displayQuoteStatus(x.status, x.validUntil.toISOString().slice(0, 10), todayStr());
  return (
    <main className="invoice-sheet">
      <div className="no-print btn-row" style={{ marginBottom: "1rem" }}>
        <PrintButton />
        <a className="btn ghost" href={`/api/quotations/${x.id}/pdf`}>Download PDF</a>
        <Link className="btn ghost" href={`/quotations/${x.id}`}>Back</Link>
      </div>
      {x.status === "DRAFT" && <p className="invoice-mark">DRAFT — not sent</p>}
      {shown === "EXPIRED" && <p className="invoice-mark">EXPIRED</p>}
      {x.status === "REJECTED" && <p className="invoice-mark">REJECTED</p>}
      <Letterhead t={tpl}>
        <h2>Quotation</h2>
        <div className="num">{x.number}</div>
        <div>Status: {quoteStatusLabel(shown)}</div>
      </Letterhead>
      <section className="invoice-meta">
        <div>
          <b>Prepared for</b>
          <div>{x.client.name}</div>
          {x.client.address && <div style={{ whiteSpace: "pre-line" }}>{x.client.address}</div>}
          {x.client.email && <div>{x.client.email}</div>}
          {x.client.taxId && <div>Tax no. {x.client.taxId}</div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <div>Issued: <span className="num">{fmtDate(x.issueDate)}</span></div>
          <div>Valid until: <span className="num">{fmtDate(x.validUntil)}</span></div>
        </div>
      </section>
      <table className="invoice-table">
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
      {x.terms && <p style={{ whiteSpace: "pre-line", marginTop: "1.5rem" }}><b>Terms and conditions</b><br />{x.terms}</p>}
      <DocFooter t={tpl} />
    </main>
  );
}
