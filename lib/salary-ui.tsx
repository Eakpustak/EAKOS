import Link from "next/link";
import { Wallet } from "lucide-react";
import { fmtDate } from "./tasks";
import { EmptyState, Person } from "./ui";
import { formatMoney, payslipStatusLabel, periodLabel, type Line } from "./salary";

export function PayslipBadge({ status }: { status: string }) {
  return <span className={`badge st-${status.toLowerCase()}`}>{payslipStatusLabel(status)}</span>;
}

/** Basic pay, then allowance and deduction lines, as a small table. */
export function StructureTable({ currency, basicMinor, lines }: { currency: string; basicMinor: number; lines: Line[] }) {
  const al = lines.filter((l) => l.kind === "ALLOWANCE");
  const de = lines.filter((l) => l.kind === "DEDUCTION");
  const gross = basicMinor + al.reduce((s, l) => s + l.amountMinor, 0);
  const net = gross - de.reduce((s, l) => s + l.amountMinor, 0);
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Item</th><th className="num">Per month</th></tr></thead>
        <tbody>
          <tr><td>Basic pay</td><td className="num">{formatMoney(basicMinor, currency)}</td></tr>
          {al.map((l) => <tr key={`a-${l.name}`}><td>{l.name} <span className="muted">(allowance)</span></td><td className="num">{formatMoney(l.amountMinor, currency)}</td></tr>)}
          <tr><td><b>Gross</b></td><td className="num"><b>{formatMoney(gross, currency)}</b></td></tr>
          {de.map((l) => <tr key={`d-${l.name}`}><td>{l.name} <span className="muted">(deduction)</span></td><td className="num">− {formatMoney(l.amountMinor, currency)}</td></tr>)}
          <tr><td><b>Before unpaid leave</b></td><td className="num"><b>{formatMoney(net, currency)}</b></td></tr>
        </tbody>
      </table>
    </div>
  );
}

type Row = { id: string; period: string; status: string; currency: string; netMinor: number; employee?: { displayName: string } };

export function PayslipTable({ rows, showPerson, empty }: { rows: Row[]; showPerson?: boolean; empty: string }) {
  if (rows.length === 0) return <div className="table-wrap"><EmptyState icon={Wallet} title="No payslips">{empty}</EmptyState></div>;
  return (
    <div className="table-wrap">
      <div className="table-scroll">
        <table className="responsive">
          <thead><tr>{showPerson && <th>Person</th>}<th>Month</th><th>Status</th><th className="num">Net pay</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {showPerson && <td className="primary"><Person name={r.employee?.displayName ?? "Unknown"} /></td>}
                <td data-label="Month" className={showPerson ? undefined : "primary"}><Link className="row-link" href={`/salary/payslips/${r.id}`}>{periodLabel(r.period)}</Link></td>
                <td data-label="Status"><PayslipBadge status={r.status} /></td>
                <td data-label="Net pay" className="num">{formatMoney(r.netMinor, r.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const dateOnly = (d: Date) => fmtDate(d);
