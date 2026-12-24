import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { Alert, PageHeader } from "@/lib/ui";
import { param } from "@/lib/list-ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { PayslipTable, StructureTable } from "@/lib/salary-ui";
import { formatMoney, mayManageSalaryOf, maySeeSalaryOf, payslipReadWhere, revisionInForce, salaryRevisionReadWhere, type Line } from "@/lib/salary";

export const dynamic = "force-dynamic";
export const metadata = { title: "Salary" };
type SP = Record<string, string | string[] | undefined>;

export default async function PersonSalary(props: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const id = params.id;
  // Same reply for a missing person and a forbidden one, so IDs cannot be probed.
  if (!maySeeSalaryOf(user, id)) redirect(can(user, "hr.salary.manage") ? "/salary" : "/");
  const subject = await db.user.findUnique({ where: { id }, select: { id: true, displayName: true, status: true } });
  if (!subject) redirect("/salary");

  const today = todayStr();
  const [revisions, payslips] = await Promise.all([
    db.salaryRevision.findMany({
      where: { AND: [{ employeeId: id }, salaryRevisionReadWhere(user)] }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 100,
      include: { components: { orderBy: { position: "asc" } }, createdBy: { select: { displayName: true } } },
    }),
    db.payslip.findMany({ where: { AND: [{ employeeId: id }, payslipReadWhere(user)] }, orderBy: { period: "desc" }, take: 36, select: { id: true, period: true, status: true, currency: true, netMinor: true } }),
  ]);
  // Every time the HR head opens someone else's record it is written to the audit log (amounts are not).
  if (user.id !== id) await db.auditEvent.create({ data: { actorUserId: user.id, action: "salary.view", resourceType: "salary", resourceId: id, outcome: "success" } });

  const current = revisionInForce(revisions, today);
  const toLines = (r: (typeof revisions)[number]): Line[] => r.components.map((c) => ({ kind: c.kind as Line["kind"], name: c.name, amountMinor: c.amountMinor }));
  const own = user.id === id;
  const manage = mayManageSalaryOf(user, id) && subject.status === "ACTIVE";
  return (
    <Shell>
      <PageHeader title={own ? "My salary" : `Salary: ${subject.displayName}`}
        crumbs={can(user, "hr.salary.manage") ? [{ label: "Salary & payslips", href: "/salary" }, { label: subject.displayName }] : undefined}
        description={own ? "Your current salary, how it has changed, and your payslips." : "Restricted. Opening this page is recorded."}
        actions={manage && <Link className="btn" href={`/salary/people/${encodeURIComponent(id)}/new`}><Plus className="ic" aria-hidden="true" />{current ? "Revise salary" : "Set salary"}</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {own && can(user, "hr.salary.manage") && <Alert kind="info">Your own salary is set by another head of Human Resources, never by you.</Alert>}
      <h2 style={{ margin: "1rem 0 .75rem" }}>Current salary</h2>
      {current ? (
        <>
          <p className="muted">In force since {fmtDate(current.effectiveFrom)} · {current.currency} · {current.reason}</p>
          <StructureTable currency={current.currency} basicMinor={current.basicMinor} lines={toLines(current)} />
          <p className="muted">Approved unpaid leave reduces each month&apos;s pay by gross × unpaid days ÷ days in the month.</p>
        </>
      ) : <p className="muted">{own ? "No salary has been recorded for you yet." : "No salary is in force yet."}</p>}

      <h2 style={{ margin: "1.5rem 0 .75rem" }}>Payslips</h2>
      <PayslipTable rows={payslips} empty={own ? "No payslip has been published for you yet." : "No payslips yet."} />

      <h2 style={{ margin: "1.5rem 0 .75rem" }}>History of changes</h2>
      {revisions.length === 0 ? <p className="muted">Nothing recorded.</p> : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Effective from</th><th className="num">Basic</th><th className="num">Gross</th><th>Reason</th><th>Entered by</th></tr></thead>
            <tbody>
              {revisions.map((r) => {
                const gross = r.basicMinor + r.components.filter((c) => c.kind === "ALLOWANCE").reduce((s, c) => s + c.amountMinor, 0);
                return (
                  <tr key={r.id}>
                    <td className="primary">{fmtDate(r.effectiveFrom)}{r.id === current?.id && <span className="sub-line">In force</span>}{r.effectiveFrom.toISOString().slice(0, 10) > today && <span className="sub-line">Scheduled</span>}</td>
                    <td data-label="Basic" className="num">{formatMoney(r.basicMinor, r.currency)}</td>
                    <td data-label="Gross" className="num">{formatMoney(gross, r.currency)}</td>
                    <td data-label="Reason">{r.reason}</td>
                    <td data-label="Entered by">{r.createdBy.displayName}<span className="sub-line">{fmtDate(r.createdAt)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></div>
      )}
    </Shell>
  );
}
