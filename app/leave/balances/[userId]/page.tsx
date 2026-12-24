import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { Segmented, listHref, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDateTime } from "@/lib/tasks";
import { MAX_ADJUST, MAX_ADJUST_REASON } from "@/lib/leave-balance";
import { balancesForUser } from "@/lib/leave-balance-server";
import { BalanceList } from "@/lib/leave-balance-ui";
import { addLeaveAdjustment } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave balance" };
type SP = Record<string, string | string[] | undefined>;

/** One person's balances and adjustment history. The person themselves, or the HR head. Same redirect for missing and forbidden. */
export default async function PersonBalance(props: { params: Promise<{ userId: string }>; searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const hr = can(user, "hr.leave_balances.manage");
  const self = params.userId === user.id;
  if (!hr && !self) redirect("/leave");
  const person = await db.user.findUnique({ where: { id: params.userId }, select: { id: true, displayName: true } });
  if (!person) redirect(hr ? "/leave/balances" : "/leave");

  const now = new Date().getUTCFullYear();
  const years = [now - 1, now, now + 1];
  const year = years.includes(Number(param(searchParams.year))) ? Number(param(searchParams.year)) : now;
  const [balances, adjustments, quotaTypes] = await Promise.all([
    balancesForUser(person.id, year),
    db.leaveBalanceAdjustment.findMany({
      where: { userId: person.id }, orderBy: { createdAt: "desc" }, take: 50,
      include: { policy: { select: { name: true } }, createdBy: { select: { displayName: true } } },
    }),
    hr && !self ? db.leavePolicy.findMany({ where: { active: true, annualDays: { not: null } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const base = `/leave/balances/${encodeURIComponent(person.id)}`;

  return (
    <Shell>
      <PageHeader title={self ? "My leave balance" : `Leave balance: ${person.displayName}`}
        crumbs={[{ label: "Leave", href: "/leave" }, ...(hr ? [{ label: "Balances", href: "/leave/balances" }] : []), { label: self ? "Mine" : person.displayName }]}
        description="Days left per leave type. Pending requests already hold their days; rejected and cancelled ones give them back." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Year" items={years.map((y) => ({ label: String(y), href: listHref(base, { year: y === now ? null : y }), active: y === year }))} />
      <div className="layout-2">
        <div className="stack">
          {balances.length === 0 ? <Alert kind="info">No leave type with a quota is set up yet.</Alert> : <BalanceList balances={balances} year={year} />}
          <section className="card" aria-labelledby="adj-h">
            <div className="card-head"><h2 id="adj-h">Adjustments</h2></div>
            {adjustments.length === 0 ? <div className="card-body"><p className="muted">No adjustments.</p></div> : (
              <ul className="list">
                {adjustments.map((a) => (
                  <li key={a.id}>
                    <div className="grow">
                      <b>{a.days > 0 ? "+" : ""}{a.days} {a.policy.name}</b> for {a.year}
                      <span className="sub-line muted">by {a.createdBy.displayName} · {fmtDateTime(a.createdAt)}</span>
                      <p className="desc">{a.reason}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <aside className="stack" aria-label="Adjust">
          {hr && self && <Alert kind="info">You can&apos;t adjust your own balance.</Alert>}
          {quotaTypes.length > 0 && (
            <section className="card" aria-labelledby="add-h">
              <div className="card-head"><h2 id="add-h">Adjust balance</h2></div>
              <div className="card-body">
                <form action={addLeaveAdjustment}>
                  <input type="hidden" name="userId" value={person.id} />
                  <Field id="policyId" label="Leave type" required>
                    <select id="policyId" name="policyId" required defaultValue="">
                      <option value="" disabled>Choose…</option>
                      {quotaTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </Field>
                  <Field id="year" label="Year" required>
                    <select id="year" name="year" defaultValue={String(year)}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
                  </Field>
                  <Field id="days" label="Days" required hint={`Add with a number (2), take away with a minus (-3). Up to ${MAX_ADJUST}.`}>
                    <input id="days" name="days" required inputMode="numeric" pattern="[+-]?[0-9]+" />
                  </Field>
                  <Field id="reason" label="Reason" required hint="For example: joined in July, half the yearly quota. The person can read it.">
                    <textarea id="reason" name="reason" rows={3} required maxLength={MAX_ADJUST_REASON} />
                  </Field>
                  <SubmitButton>Save adjustment</SubmitButton>
                </form>
                <p className="muted">Adjustments can&apos;t be edited or deleted. To undo one, add the opposite number.</p>
              </div>
            </section>
          )}
          {self && <p className="muted"><Link href="/leave/new">Request leave</Link></p>}
        </aside>
      </div>
    </Shell>
  );
}
