import Link from "next/link";
import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader, Person } from "@/lib/ui";
import { Segmented, listHref, param } from "@/lib/list-ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { formatMoney, periodLabel, recentPeriods, revisionInForce, summariseMonth } from "@/lib/salary";

export const dynamic = "force-dynamic";
export const metadata = { title: "Salary & payslips" };
type SP = Record<string, string | string[] | undefined>;

export default async function Salary(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  // Everyone but the HR head has exactly one place to look: their own record.
  if (!can(user, "hr.salary.manage")) redirect(`/salary/people/${encodeURIComponent(user.id)}`);
  const view = param(searchParams.view) === "payroll" ? "payroll" : "people";
  const today = todayStr();

  const body = view === "people" ? await People(today) : await Payroll(today);
  return (
    <Shell>
      <PageHeader title="Salary & payslips" description="Restricted to the head of Human Resources. Records and payslips only: nothing here moves money, and it is not statutory payroll." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Salary view" items={[
        { label: "People", href: listHref("/salary", {}), active: view === "people" },
        { label: "Payroll by month", href: listHref("/salary", { view: "payroll" }), active: view === "payroll" },
        { label: "My own salary", href: `/salary/people/${encodeURIComponent(user.id)}`, active: false },
      ]} />
      {body}
    </Shell>
  );
}

async function People(today: string) {
  const people = await db.user.findMany({
    where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, take: 1000,
    select: { id: true, displayName: true, salaryRevisions: { select: { effectiveFrom: true, createdAt: true, currency: true, basicMinor: true, components: { select: { kind: true, amountMinor: true } } } } },
  });
  if (people.length === 0) return <div className="table-wrap"><EmptyState icon={Wallet} title="No people">There are no active people yet.</EmptyState></div>;
  return (
    <div className="table-wrap">
      <div className="table-scroll">
        <table className="responsive">
          <thead><tr><th>Person</th><th className="num">Basic</th><th className="num">Gross</th><th>In force since</th></tr></thead>
          <tbody>
            {people.map((p) => {
              const r = revisionInForce(p.salaryRevisions, today);
              const gross = r ? r.basicMinor + r.components.filter((c) => c.kind === "ALLOWANCE").reduce((s, c) => s + c.amountMinor, 0) : 0;
              const upcoming = p.salaryRevisions.some((x) => x.effectiveFrom.toISOString().slice(0, 10) > today);
              return (
                <tr key={p.id}>
                  <td className="primary"><Link className="row-link" href={`/salary/people/${p.id}`}><Person name={p.displayName} /></Link></td>
                  <td data-label="Basic" className="num">{r ? formatMoney(r.basicMinor, r.currency) : <span className="muted">Not set</span>}</td>
                  <td data-label="Gross" className="num">{r ? formatMoney(gross, r.currency) : "—"}</td>
                  <td data-label="In force since">{r ? fmtDate(r.effectiveFrom) : "—"}{upcoming && <span className="sub-line">A later change is scheduled</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

async function Payroll(today: string) {
  const periods = recentPeriods(today, 12);
  const rows = await db.payslip.findMany({ where: { period: { in: periods } }, select: { period: true, status: true, currency: true, netMinor: true }, take: 20000 });
  return (
    <div className="table-wrap">
      <div className="table-scroll">
        <table className="responsive">
          <thead><tr><th>Month</th><th className="num">Payslips</th><th className="num">Draft</th><th className="num">Published</th><th className="num">Paid</th><th className="num">Net total</th></tr></thead>
          <tbody>
            {periods.map((p) => {
              const s = summariseMonth(rows.filter((r) => r.period === p));
              return (
                <tr key={p}>
                  <td className="primary"><Link className="row-link" href={`/salary/payroll/${p}`}>{periodLabel(p)}</Link></td>
                  <td data-label="Payslips" className="num">{s.count}</td>
                  <td data-label="Draft" className="num">{s.draft}</td>
                  <td data-label="Published" className="num">{s.published}</td>
                  <td data-label="Paid" className="num">{s.paid}</td>
                  <td data-label="Net total" className="num">{s.netTotal !== null && s.currency ? formatMoney(s.netTotal, s.currency) : s.count ? "Mixed currencies" : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
