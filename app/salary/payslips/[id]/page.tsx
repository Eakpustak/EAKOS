import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { param } from "@/lib/list-ui";
import { fmtDateTime } from "@/lib/tasks";
import { PrintButton } from "@/lib/print-button";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { PayslipBadge } from "@/lib/salary-ui";
import { decidePayslip, formatMoney, mayReadPayslip, periodLabel, readLines } from "@/lib/salary";
import { actOnPayslip } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payslip" };
type SP = Record<string, string | string[] | undefined>;

export default async function PayslipPage(props: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const p = await db.payslip.findUnique({
    where: { id: params.id },
    include: { employee: { select: { displayName: true } }, paidBy: { select: { displayName: true } }, publishedBy: { select: { displayName: true } }, voidedBy: { select: { displayName: true } } },
  });
  // Same reply for missing and forbidden so IDs cannot be probed.
  if (!p || !mayReadPayslip(user, p)) redirect("/salary");
  if (p.employeeId !== user.id) await db.auditEvent.create({ data: { actorUserId: user.id, action: "salary.payslip_view", resourceType: "payslip", resourceId: p.id, outcome: "success" } });

  const lines = readLines(p.lines);
  const al = lines.filter((l) => l.kind === "ALLOWANCE");
  const de = lines.filter((l) => l.kind === "DEDUCTION");
  const m = (n: number) => formatMoney(n, p.currency);
  const allowed = (a: string) => decidePayslip(user, p, a, a === "pay" ? "ref" : "reason").ok;
  const own = p.employeeId === user.id;
  return (
    <Shell>
      <PageHeader title={`Payslip: ${periodLabel(p.period)}`}
        crumbs={[{ label: own ? "My salary" : "Salary & payslips", href: own ? `/salary/people/${p.employeeId}` : `/salary/payroll/${p.period}` }, { label: periodLabel(p.period) }]}
        description={`For ${p.employee.displayName}`} actions={<PrintButton />} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <p><PayslipBadge status={p.status} /></p>
      <div className="table-wrap"><div className="table-scroll">
        <table>
          <thead><tr><th>Item</th><th className="num">Amount</th></tr></thead>
          <tbody>
            <tr><td>Basic pay</td><td className="num">{m(p.basicMinor)}</td></tr>
            {al.map((l) => <tr key={`a-${l.name}`}><td>{l.name}</td><td className="num">{m(l.amountMinor)}</td></tr>)}
            <tr><td><b>Gross</b></td><td className="num"><b>{m(p.grossMinor)}</b></td></tr>
            <tr><td>Unpaid leave: {p.unpaidLeaveDays} of {p.daysInMonth} days</td><td className="num">− {m(p.lopMinor)}</td></tr>
            {de.map((l) => <tr key={`d-${l.name}`}><td>{l.name}</td><td className="num">− {m(l.amountMinor)}</td></tr>)}
            <tr><td><b>Net pay</b></td><td className="num"><b>{m(p.netMinor)}</b></td></tr>
          </tbody>
        </table>
      </div></div>
      <p className="muted">
        {p.publishedAt && <>Published {fmtDateTime(p.publishedAt)}{p.publishedBy ? ` by ${p.publishedBy.displayName}` : ""}. </>}
        {p.paidAt && <>Marked paid {fmtDateTime(p.paidAt)}{p.paidBy ? ` by ${p.paidBy.displayName}` : ""}, reference {p.paymentRef}. </>}
        {p.voidedAt && <>Voided {fmtDateTime(p.voidedAt)}{p.voidedBy ? ` by ${p.voidedBy.displayName}` : ""}: {p.voidReason}. </>}
      </p>
      <div className="btn-row">
        {allowed("publish") && <form action={actOnPayslip}><input type="hidden" name="payslipId" value={p.id} /><input type="hidden" name="action" value="publish" /><SubmitButton className="btn">Publish to {p.employee.displayName}</SubmitButton></form>}
        {allowed("discard") && <form action={actOnPayslip}><input type="hidden" name="payslipId" value={p.id} /><input type="hidden" name="action" value="discard" /><ConfirmSubmit danger buttonClass="btn ghost" label="Discard draft" title="Discard this draft payslip?" message="The draft is deleted. You can make it again from the payroll page." confirmLabel="Discard draft" /></form>}
      </div>
      {allowed("pay") && (
        <form action={actOnPayslip} className="panel form-narrow">
          <input type="hidden" name="payslipId" value={p.id} /><input type="hidden" name="action" value="pay" />
          <label htmlFor="payref">Payment reference <span className="req" aria-hidden="true">*</span></label>
          <input id="payref" name="text" required minLength={3} maxLength={200} placeholder="Transfer or cheque number" />
          <div className="btn-row"><SubmitButton>Mark as paid</SubmitButton></div>
          <span className="hint">Records that someone paid it. Nothing is paid by this button.</span>
        </form>
      )}
      {allowed("void") && (
        <form action={actOnPayslip} className="panel form-narrow">
          <input type="hidden" name="payslipId" value={p.id} /><input type="hidden" name="action" value="void" />
          <label htmlFor="voidwhy">Void this payslip</label>
          <input id="voidwhy" name="text" required minLength={3} maxLength={300} placeholder="Why is it being withdrawn?" />
          <div className="btn-row"><SubmitButton className="btn ghost">Void and allow a corrected one</SubmitButton></div>
        </form>
      )}
      <p><Link href={own ? `/salary/people/${p.employeeId}` : `/salary/payroll/${p.period}`}>Back</Link></p>
    </Shell>
  );
}
