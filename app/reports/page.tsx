import { Download } from "lucide-react";
import { can } from "@/lib/permissions";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/lib/ui";
import { todayStr, visibleTaskWhere } from "@/lib/tasks";
import { formatMoney } from "@/lib/sales-invoices";
import { exportableKinds } from "@/lib/csv-export";
import { AGE_BUCKETS, agingByCurrency, countByMonth, lastMonths, monthLabel, sumByCurrencyMonth, sumByKey, tasksByPerson } from "@/lib/reports";
import { chargeableDays } from "@/lib/leave-balance";
import { loadDayCount, loadHolidaySet } from "@/lib/leave-balance-server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reports" };

const EXPORT_LABEL: Record<string, string> = {
  tasks: "Tasks you can see", leave: "Leave requests", expenses: "Expenses", "sales-invoices": "Sales invoices", clients: "Clients", people: "People",
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Reports. Every section only summarises rows the viewer could already open; sections they have no access to are not shown. */
export default async function Reports() {
  const user = await requireUser();
  const today = todayStr();
  const months6 = lastMonths(today, 6);
  const months12 = lastMonths(today, 12);
  const from12 = new Date(`${months12[0]}-01T00:00:00.000Z`);
  const year = Number(today.slice(0, 4));
  const yearStart = new Date(`${year}-01-01T00:00:00.000Z`);
  const sales = can(user, "finance.records.read");
  const expensesAll = can(user, "finance.expenses.read_all");
  const leaveAll = can(user, "hr.leave.read_all");

  const [tasks, invoices, payments, expenses, leave] = await Promise.all([
    db.task.findMany({
      where: { AND: [visibleTaskWhere(user), { OR: [{ status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] } }, { completedAt: { gte: new Date(`${months6[0]}-01T00:00:00.000Z`) } }] }] },
      select: { status: true, dueAt: true, completedAt: true, assignee: { select: { displayName: true } } }, take: 20000,
    }),
    sales ? db.salesInvoice.findMany({ where: { status: { notIn: ["DRAFT", "CANCELLED"] } }, select: { issueDate: true, dueDate: true, currency: true, totalMinor: true, paidMinor: true, status: true }, take: 20000 }) : [],
    sales ? db.salesInvoiceEvent.findMany({ where: { action: "pay", createdAt: { gte: from12 } }, select: { createdAt: true, amountMinor: true, invoice: { select: { currency: true } } }, take: 20000 }) : [],
    expensesAll ? db.expense.findMany({ where: { status: { in: ["APPROVED", "PAID"] }, expenseDate: { gte: yearStart } }, select: { category: true, currency: true, amountMinor: true }, take: 20000 }) : [],
    leaveAll ? db.leaveRequest.findMany({ where: { status: "APPROVED", endDate: { gte: yearStart }, startDate: { lte: new Date(`${year}-12-31T00:00:00.000Z`) } }, select: { leaveType: true, startDate: true, endDate: true }, take: 20000 }) : [],
  ]);

  const open = tasks.filter((t) => ["TODO", "IN_PROGRESS", "BLOCKED"].includes(t.status));
  const overdue = open.filter((t) => t.dueAt && iso(t.dueAt) < today).length;
  const doneByMonth = countByMonth(tasks.filter((t) => t.status === "DONE" && t.completedAt).map((t) => t.completedAt!), months6);
  const people = tasksByPerson(tasks.map((t) => ({ assignee: t.assignee.displayName, status: t.status, dueISO: t.dueAt ? iso(t.dueAt) : null, completedAt: t.completedAt })), today).slice(0, 25);

  const invoiced = sumByCurrencyMonth(invoices.map((i) => ({ at: i.issueDate, currency: i.currency, minor: i.totalMinor })), months12);
  const collected = sumByCurrencyMonth(payments.map((p) => ({ at: p.createdAt, currency: p.invoice.currency, minor: p.amountMinor ?? 0 })), months12);
  const aging = agingByCurrency(invoices.map((i) => ({ dueISO: iso(i.dueDate), currency: i.currency, outstandingMinor: i.totalMinor - i.paidMinor })), today);
  const byCategory = sumByKey(expenses.map((e) => ({ key: e.category, currency: e.currency, minor: e.amountMinor })));

  let leaveByType: { type: string; requests: number; days: number }[] = [];
  if (leaveAll) {
    const mode = await loadDayCount();
    const hol = await loadHolidaySet(year, year, mode);
    const m = new Map<string, { type: string; requests: number; days: number }>();
    for (const l of leave) {
      const s = l.startDate < yearStart ? yearStart : l.startDate;
      const yEnd = new Date(`${year}-12-31T00:00:00.000Z`);
      const e = l.endDate > yEnd ? yEnd : l.endDate;
      const r = m.get(l.leaveType) ?? { type: l.leaveType, requests: 0, days: 0 };
      r.requests++; r.days += chargeableDays(s, e, mode, hol); m.set(l.leaveType, r);
    }
    leaveByType = [...m.values()].sort((a, b) => b.days - a.days);
  }

  const kinds = exportableKinds(user);
  const currencies = [...new Set([...invoiced.keys(), ...collected.keys()])].sort();
  return (
    <Shell>
      <PageHeader title="Reports" description="Summaries of what you can already see. Download any list as CSV to open in Excel or Google Sheets." />
      <div className="stack">
        <section className="card"><div className="card-body">
          <h2>Download as CSV</h2>
          <div className="btn-row">
            {kinds.map((k) => <a key={k} className="btn ghost" href={`/api/export/${k}`}><Download className="ic" aria-hidden="true" />{k === "leave" && !leaveAll ? "My leave" : k === "expenses" && !expensesAll ? "My expenses" : EXPORT_LABEL[k]}</a>)}
          </div>
        </div></section>

        <section className="card"><div className="card-body">
          <h2>Tasks</h2>
          <div className="stats">
            <div className="stat"><span className="stat-top">Open</span><span className="stat-num">{open.length}</span></div>
            <div className={`stat${overdue ? " bad" : ""}`}><span className="stat-top">Overdue</span><span className="stat-num">{overdue}</span></div>
            <div className="stat"><span className="stat-top">Done, last 30 days</span><span className="stat-num">{people.reduce((s, p) => s + p.doneRecent, 0)}</span></div>
          </div>
          <div className="table-scroll"><table>
            <caption className="sr-only">Tasks completed per month</caption>
            <thead><tr><th>Completed</th>{months6.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}</tr></thead>
            <tbody><tr><td>Tasks</td>{doneByMonth.map((n, i) => <td key={i} className="num">{n}</td>)}</tr></tbody>
          </table></div>
          {people.length > 0 && (
            <div className="table-scroll mt-4"><table className="responsive">
              <caption className="sr-only">Work per person</caption>
              <thead><tr><th>Person</th><th className="num">Open</th><th className="num">Overdue</th><th className="num">Done (30 days)</th></tr></thead>
              <tbody>{people.map((p) => (
                <tr key={p.name}><td className="primary">{p.name}</td><td data-label="Open" className="num">{p.open}</td><td data-label="Overdue" className="num">{p.overdue}</td><td data-label="Done (30 days)" className="num">{p.doneRecent}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </div></section>

        {sales && (
          <section className="card"><div className="card-body">
            <h2>Sales: invoiced and collected</h2>
            {currencies.length === 0 ? <p className="muted">No sent invoices in the last 12 months.</p> : (
              <div className="table-scroll"><table>
                <thead><tr><th>Month</th>{currencies.flatMap((c) => [<th key={`${c}i`} className="num">Invoiced ({c})</th>, <th key={`${c}c`} className="num">Collected ({c})</th>])}</tr></thead>
                <tbody>{months12.map((m, i) => (
                  <tr key={m}><td>{monthLabel(m)}</td>{currencies.flatMap((c) => [
                    <td key={`${c}i`} className="num">{formatMoney(invoiced.get(c)?.[i] ?? 0, c)}</td>,
                    <td key={`${c}c`} className="num">{formatMoney(collected.get(c)?.[i] ?? 0, c)}</td>,
                  ])}</tr>
                ))}</tbody>
              </table></div>
            )}
            <h3 className="mt-5">Money owed, by how late</h3>
            {aging.size === 0 ? <p className="muted">Nothing is owed.</p> : (
              <div className="table-scroll"><table>
                <thead><tr><th>Currency</th>{AGE_BUCKETS.map((b) => <th key={b} className="num">{b}</th>)}</tr></thead>
                <tbody>{[...aging].map(([c, v]) => <tr key={c}><td>{c}</td>{v.map((n, i) => <td key={i} className="num">{formatMoney(n, c)}</td>)}</tr>)}</tbody>
              </table></div>
            )}
          </div></section>
        )}

        {expensesAll && (
          <section className="card"><div className="card-body">
            <h2>Expenses this year by category</h2>
            <p className="muted">Approved and paid expenses dated {year}.</p>
            {byCategory.length === 0 ? <p className="muted">None yet.</p> : (
              <div className="table-scroll"><table>
                <thead><tr><th>Category</th><th className="num">Amount</th></tr></thead>
                <tbody>{byCategory.map((r) => <tr key={`${r.currency}-${r.key}`}><td>{r.key}</td><td className="num">{formatMoney(r.minor, r.currency)}</td></tr>)}</tbody>
              </table></div>
            )}
          </div></section>
        )}

        {leaveAll && (
          <section className="card"><div className="card-body">
            <h2>Leave taken this year</h2>
            <p className="muted">Approved leave in {year}, counted the way leave balances count days.</p>
            {leaveByType.length === 0 ? <p className="muted">None yet.</p> : (
              <div className="table-scroll"><table>
                <thead><tr><th>Leave type</th><th className="num">Requests</th><th className="num">Days</th></tr></thead>
                <tbody>{leaveByType.map((r) => <tr key={r.type}><td>{r.type}</td><td className="num">{r.requests}</td><td className="num">{r.days}</td></tr>)}</tbody>
              </table></div>
            )}
          </div></section>
        )}
      </div>
    </Shell>
  );
}
