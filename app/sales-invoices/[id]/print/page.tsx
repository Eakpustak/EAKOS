import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/tasks";
import { bpsToPercent, computeTotals, formatMoney, milliToQty, outstandingMinor, statusLabel } from "@/lib/sales-invoices";
import { PrintButton } from "@/lib/print-button";
import { loadTemplate } from "@/lib/doc-template-store";
import { DocFooter, Letterhead } from "@/lib/doc-template-ui";

import { gstTaxRows, type GstMode } from "@/lib/gst";
import { GstPartyLines, GstSummaryTable } from "@/lib/gst-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoice" };

/** Print view: a clean A4 page for the browser's print dialog. The downloadable PDF is built on the server (`/api/sales-invoices/[id]/pdf`, lib/pdf-document.ts) and mirrors this page. */
export default async function PrintInvoice(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const x = await db.salesInvoice.findUnique({
    where: { id: params.id },
    include: { client: { select: { name: true, email: true, phone: true, address: true, taxId: true } }, lines: { orderBy: { position: "asc" } } },
  });
  if (!x) redirect("/sales-invoices");
  await db.auditEvent.create({ data: { actorUserId: user.id, action: "sales-invoice.print", resourceType: "sales-invoice", resourceId: x.id, outcome: "success" } });
  const t = computeTotals(x.lines, x.discountBps);
  const gst = (x.gstMode === "INTRA" || x.gstMode === "INTER" ? x.gstMode : null) as GstMode | null;
  const m = (n: number) => formatMoney(n, x.currency);
  const tpl = await loadTemplate();
  return (
    <main className="invoice-sheet">
      <div className="no-print btn-row" style={{ marginBottom: "1rem" }}>
        <PrintButton />
        <a className="btn ghost" href={`/api/sales-invoices/${x.id}/pdf`}>Download PDF</a>
        <Link className="btn ghost" href={`/sales-invoices/${x.id}`}>Back</Link>
      </div>
      {x.status === "DRAFT" && <p className="invoice-mark">DRAFT — not sent</p>}
      {x.status === "CANCELLED" && <p className="invoice-mark">CANCELLED</p>}
      <Letterhead t={tpl}>
        <h2>{gst ? "Tax invoice" : "Invoice"}</h2>
        {gst && x.sellerGstin && <div>GSTIN {x.sellerGstin}</div>}
        <div className="num">{x.number}</div>
        <div>Status: {statusLabel(x.status)}</div>
      </Letterhead>
      <section className="invoice-meta">
        <div>
          <b>Bill to</b>
          <div>{x.client.name}</div>
          {x.client.address && <div style={{ whiteSpace: "pre-line" }}>{x.client.address}</div>}
          {x.client.email && <div>{x.client.email}</div>}
          {gst ? <GstPartyLines buyerGstin={x.buyerGstin} placeOfSupply={x.placeOfSupply} /> : x.client.taxId && <div>Tax no. {x.client.taxId}</div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <div>Issued: <span className="num">{fmtDate(x.issueDate)}</span></div>
          <div>Due: <span className="num">{fmtDate(x.dueDate)}</span></div>
        </div>
      </section>
      <table className="invoice-table">
        <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax</th><th>Amount</th></tr></thead>
        <tbody>
          {x.lines.map((l, i) => (
            <tr key={l.id}>
              <td>{l.description}{l.hsnSac && <div className="muted">{l.hsnSac.startsWith("99") ? "SAC" : "HSN"} {l.hsnSac}</div>}</td><td className="num">{milliToQty(l.quantityMilli)}</td><td className="num">{m(l.unitPriceMinor)}</td>
              <td className="num">{l.taxBps ? `${bpsToPercent(l.taxBps)}%` : "—"}</td><td className="num">{m(t.lines[i].netMinor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={4}>Subtotal</td><td className="num">{m(x.subtotalMinor)}</td></tr>
          {x.discountMinor > 0 && <tr><td colSpan={4}>Discount ({bpsToPercent(x.discountBps)}%)</td><td className="num">−{m(x.discountMinor)}</td></tr>}
          {gst ? gstTaxRows(gst, x.lines, t.lines).map((r) => <tr key={r.label}><td colSpan={4}>{r.label}</td><td className="num">{m(r.minor)}</td></tr>) : <tr><td colSpan={4}>Tax</td><td className="num">{m(x.taxMinor)}</td></tr>}
          <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{m(x.totalMinor)}</b></td></tr>
          {x.paidMinor > 0 && <tr><td colSpan={4}>Paid</td><td className="num">{m(x.paidMinor)}</td></tr>}
          {x.paidMinor > 0 && <tr><td colSpan={4}><b>Balance due</b></td><td className="num"><b>{m(outstandingMinor(x))}</b></td></tr>}
        </tfoot>
      </table>
      {gst && x.taxMinor > 0 && <GstSummaryTable mode={gst} lines={x.lines} computed={t.lines} currency={x.currency} />}
      {x.notes && <p style={{ whiteSpace: "pre-line", marginTop: "1.5rem" }}><b>Notes</b><br />{x.notes}</p>}
      <DocFooter t={tpl} payment />
    </main>
  );
}
