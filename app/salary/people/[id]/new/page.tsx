import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { todayStr } from "@/lib/tasks";
import { MAX_LINES, MAX_LINE_NAME, MAX_REASON, SALARY_CURRENCIES, mayManageSalaryOf, revisionInForce } from "@/lib/salary";
import { addSalaryRevision } from "../../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Revise salary" };
type SP = Record<string, string | string[] | undefined>;
const ROWS = 5; // blank lines offered per kind; the limit is MAX_LINES

export default async function NewRevision(props: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const id = params.id;
  if (!mayManageSalaryOf(user, id)) redirect("/salary");
  const subject = await db.user.findUnique({ where: { id }, select: { displayName: true, status: true } });
  if (!subject || subject.status !== "ACTIVE") redirect("/salary");

  // Start from the salary in force, so an increment is a small edit rather than a retype. The form posts every value afresh.
  const today = todayStr();
  const revs = await db.salaryRevision.findMany({ where: { employeeId: id }, include: { components: { orderBy: { position: "asc" } } }, take: 100 });
  const cur = revisionInForce(revs, today);
  const v = (k: string, fallback = "") => (searchParams[k] !== undefined ? param(searchParams[k], 400) : fallback);
  const money = (m: number) => `${Math.floor(m / 100)}.${String(m % 100).padStart(2, "0")}`;
  const rowsOf = (kind: "ALLOWANCE" | "DEDUCTION", prefix: string) => {
    const base = (cur?.components ?? []).filter((c) => c.kind === kind);
    return Array.from({ length: Math.max(ROWS, Math.min(MAX_LINES, base.length + 1)) }, (_, i) => ({
      i, name: v(`${prefix}Name${i}`, base[i]?.name ?? ""), amount: v(`${prefix}Amount${i}`, base[i] ? money(base[i].amountMinor) : ""),
    }));
  };
  const lineFields = (prefix: string, rows: ReturnType<typeof rowsOf>) => rows.slice(0, MAX_LINES).map((r) => (
    <div className="form-grid" key={r.i}>
      <Field id={`${prefix}Name${r.i}`} label={`Line ${r.i + 1} name`}><input id={`${prefix}Name${r.i}`} name={`${prefix}Name${r.i}`} maxLength={MAX_LINE_NAME} defaultValue={r.name} /></Field>
      <Field id={`${prefix}Amount${r.i}`} label="Per month"><input id={`${prefix}Amount${r.i}`} name={`${prefix}Amount${r.i}`} inputMode="decimal" autoComplete="off" defaultValue={r.amount} /></Field>
    </div>
  ));
  return (
    <Shell>
      <PageHeader title={cur ? `Revise salary: ${subject.displayName}` : `Set salary: ${subject.displayName}`}
        crumbs={[{ label: "Salary & payslips", href: "/salary" }, { label: subject.displayName, href: `/salary/people/${id}` }, { label: "New revision" }]}
        description="This adds a new entry to the history. Earlier entries and payslips already made are never changed." />
      <Flash error={param(searchParams.error, 300)} />
      <form action={addSalaryRevision} className="panel form-narrow">
        <input type="hidden" name="employeeId" value={id} />
        <input type="hidden" name="clientToken" value={v("clientToken") || randomUUID()} />
        <div className="form-grid">
          <Field id="currency" label="Currency" required>
            <select id="currency" name="currency" required defaultValue={v("currency", cur?.currency ?? "INR")}>{SALARY_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </Field>
          <Field id="basic" label="Basic pay per month" required hint="Digits with up to two decimals, for example 25000.50.">
            <input id="basic" name="basic" inputMode="decimal" autoComplete="off" required defaultValue={v("basic", cur ? money(cur.basicMinor) : "")} />
          </Field>
          <Field id="effectiveFrom" label="Takes effect on" required hint="Payslips use the salary in force on the 1st of the month, so choose the 1st for a full month.">
            <input id="effectiveFrom" name="effectiveFrom" type="date" required defaultValue={v("effectiveFrom")} />
          </Field>
          <div className="full"><Field id="reason" label="Reason" required hint="For example: joining salary, annual increment, promotion.">
            <input id="reason" name="reason" maxLength={MAX_REASON} required defaultValue={v("reason")} />
          </Field></div>
        </div>
        <h2 style={{ margin: "1.25rem 0 .5rem" }}>Allowances</h2>
        {lineFields("allowance", rowsOf("ALLOWANCE", "allowance"))}
        <h2 style={{ margin: "1.25rem 0 .5rem" }}>Deductions</h2>
        <p className="muted">Typed by hand. Tax, PF and similar amounts are not calculated here.</p>
        {lineFields("deduction", rowsOf("DEDUCTION", "deduction"))}
        <div className="btn-row">
          <SubmitButton>Save salary</SubmitButton>
          <Link className="btn ghost" href={`/salary/people/${id}`}>Cancel</Link>
        </div>
      </form>
    </Shell>
  );
}
