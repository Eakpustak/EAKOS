import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PrintButton } from "@/lib/print-button";
import { exampleNumbers } from "@/lib/doc-template";
import { loadTemplate } from "@/lib/doc-template-store";
import { DocFooter, Letterhead } from "@/lib/doc-template-ui";
import { formatMoney } from "@/lib/sales-invoices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Template preview" };

/** The saved template on made-up data, so it can be checked without creating an invoice. Reads only; nothing here is a real document. */
export default async function TemplatePreview(props: { searchParams: Promise<{ kind?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.templates.manage")) redirect("/");
  const tpl = await loadTemplate();
  const quote = searchParams.kind === "quotation";
  const ex = exampleNumbers(tpl, new Date().getUTCFullYear());
  const m = (n: number) => formatMoney(n, "INR");
  return (
    <main className="invoice-sheet">
      <div className="no-print btn-row" style={{ marginBottom: "1rem" }}>
        <PrintButton />
        <Link className={quote ? "btn quiet" : "btn"} href="/document-templates/preview">Invoice</Link>
        <Link className={quote ? "btn" : "btn quiet"} href="/document-templates/preview?kind=quotation">Quotation</Link>
        <Link className="btn ghost" href="/document-templates">Back</Link>
      </div>
      <p className="invoice-mark">SAMPLE — made-up data</p>
      <Letterhead t={tpl}>
        <h2>{quote ? "Quotation" : "Invoice"}</h2>
        <div className="num">{quote ? ex.quotation : ex.invoice}</div>
      </Letterhead>
      <section className="invoice-meta">
        <div><b>{quote ? "Prepared for" : "Bill to"}</b><div>Sample Client Pvt Ltd</div><div>12 Example Road, Sample City</div></div>
        <div style={{ textAlign: "right" }}><div>Issued: <span className="num">01 Jan</span></div><div>{quote ? "Valid until" : "Due"}: <span className="num">31 Jan</span></div></div>
      </section>
      <table className="invoice-table">
        <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax</th><th>Amount</th></tr></thead>
        <tbody><tr><td>Sample service</td><td className="num">2</td><td className="num">{m(500000)}</td><td className="num">18%</td><td className="num">{m(1000000)}</td></tr></tbody>
        <tfoot>
          <tr><td colSpan={4}>Tax</td><td className="num">{m(180000)}</td></tr>
          <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{m(1180000)}</b></td></tr>
        </tfoot>
      </table>
      {quote && tpl.quoteTerms && <p style={{ whiteSpace: "pre-line", marginTop: "1.5rem" }}><b>Terms and conditions</b><br />{tpl.quoteTerms}</p>}
      <DocFooter t={tpl} payment={!quote} />
    </main>
  );
}
