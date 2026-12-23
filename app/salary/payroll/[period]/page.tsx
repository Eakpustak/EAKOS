import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { PayslipTable } from "@/lib/salary-ui";
import { todayStr } from "@/lib/tasks";
import { formatMoney, periodLabel, summariseMonth, validatePeriod } from "@/lib/salary";
import { generatePayslips, publishDrafts } from "../../actions";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function PayrollMonth(props: { params: Promise<{ period: string }>; searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "hr.salary.manage")) redirect("/");
  const period = params.period;
  if (validatePeriod(period, todayStr())) redirect("/salary?view=payroll");

  const rows = await db.payslip.findMany({
    where: { period }, orderBy: [{ status: "asc" }, { employee: { displayName: "asc" } }], take: 2000,
    select: { id: true, period: true, status: true, currency: true, netMinor: true, employeeId: true, employee: { select: { displayName: true } } },
  });
  const s = summariseMonth(rows);
  const mine = rows.filter((r) => r.employeeId === user.id).length;
  const drafts = rows.filter((r) => r.status === "DRAFT" && r.employeeId !== user.id).length;
  return (
    <Shell>
      <PageHeader title={`Payroll: ${periodLabel(period)}`} crumbs={[{ label: "Salary & payslips", href: "/salary?view=payroll" }, { label: periodLabel(period) }]}
        description="Drafts use each person's salary in force on the 1st and subtract approved unpaid leave. Only published payslips are visible to employees." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stats" style={{ marginBottom: "1.5rem" }}>
        <div className="stat"><span className="stat-top">Payslips</span><span className="stat-num">{s.count}</span><span className="stat-note">{s.draft} draft · {s.published} published · {s.paid} paid</span></div>
        <div className="stat"><span className="stat-top">Net total</span><span className="stat-num" style={{ fontSize: "1.1rem" }}>{s.netTotal !== null && s.currency ? formatMoney(s.netTotal, s.currency) : s.count ? "Mixed currencies" : "—"}</span><span className="stat-note">Voided payslips are left out</span></div>
      </div>
      <div className="btn-row" style={{ marginBottom: "1rem" }}>
        <form action={generatePayslips}><input type="hidden" name="period" value={period} /><SubmitButton className="btn">Make drafts for everyone with a salary</SubmitButton></form>
        {drafts > 0 && <form action={publishDrafts}><input type="hidden" name="period" value={period} /><SubmitButton className="btn">Publish {drafts} draft{drafts === 1 ? "" : "s"}</SubmitButton></form>}
      </div>
      {mine > 0 && <p className="muted">Your own payslip is not listed here for you to change: another head of Human Resources has to handle it.</p>}
      <PayslipTable rows={rows.filter((r) => r.employeeId !== user.id)} showPerson empty="No payslips yet. Make drafts to start the month." />
    </Shell>
  );
}
