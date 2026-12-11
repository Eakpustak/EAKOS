import { rateSummary, stateLabel, type GstMode } from "./gst";
import { bpsToPercent, formatMoney } from "./sales-invoices";

type Computed = { netMinor: number; discountMinor: number; taxMinor: number }[];

/** Rate-wise GST table printed under a tax invoice's lines. */
export function GstSummaryTable({ mode, lines, computed, currency }: { mode: GstMode; lines: { taxBps: number }[]; computed: Computed; currency: string }) {
  const rows = rateSummary(lines.map((l, i) => ({ taxBps: l.taxBps, ...computed[i] })), mode);
  const m = (n: number) => formatMoney(n, currency);
  return (
    <table className="invoice-table gst-summary" style={{ marginTop: "1rem" }}>
      <caption style={{ textAlign: "left", fontWeight: 600 }}>GST summary</caption>
      <thead>
        <tr><th>Rate</th><th>Taxable value</th>{mode === "INTRA" ? <><th>CGST</th><th>SGST</th></> : <th>IGST</th>}</tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.rateBps}>
            <td className="num">{bpsToPercent(r.rateBps)}%</td>
            <td className="num">{m(r.taxableMinor)}</td>
            {mode === "INTRA"
              ? <><td className="num">{bpsToPercent(r.rateBps / 2)}% · {m(r.cgstMinor)}</td><td className="num">{bpsToPercent(r.rateBps / 2)}% · {m(r.sgstMinor)}</td></>
              : <td className="num">{bpsToPercent(r.rateBps)}% · {m(r.igstMinor)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Buyer GSTIN and place of supply lines for the "Bill to" block. */
export function GstPartyLines({ buyerGstin, placeOfSupply }: { buyerGstin: string | null; placeOfSupply: string | null }) {
  return (
    <>
      {buyerGstin ? <div>GSTIN {buyerGstin}</div> : <div>Unregistered buyer (no GSTIN)</div>}
      {placeOfSupply && <div>Place of supply: {stateLabel(placeOfSupply)}</div>}
    </>
  );
}
