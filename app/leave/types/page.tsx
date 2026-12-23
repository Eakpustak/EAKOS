import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { LEAVE_TYPES } from "@/lib/leave";
import { DAY_COUNTS, DAY_COUNT_LABEL, MAX_QUOTA, MAX_TYPE_NAME } from "@/lib/leave-balance";
import { loadDayCount, loadPolicies } from "@/lib/leave-balance-server";
import { createLeaveType, setDayCount, updateLeaveType } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave types and quotas" };

export default async function LeaveTypes(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "hr.leave_types.manage")) redirect("/leave");
  const [policies, dayCount] = await Promise.all([loadPolicies(), loadDayCount()]);
  const anyActive = policies.some((p) => p.active);

  return (
    <Shell>
      <PageHeader title="Leave types and quotas" crumbs={[{ label: "Leave", href: "/leave" }, { label: "Leave types" }]}
        description="Set the leave types people can ask for and how many days each person gets per calendar year. Balances are worked out from approved and pending requests." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {!anyActive && (
        <Alert kind="info">
          No leave type is set up yet, so people choose from the old fixed list ({LEAVE_TYPES.join(", ")}) and nothing is limited.
          As soon as you add one type, only your types are offered. To keep old requests counting, use the same names.
        </Alert>
      )}
      <div className="stack">
        <section className="card" aria-labelledby="t-h">
          <div className="card-head"><h2 id="t-h">Leave types</h2></div>
          {policies.length === 0 ? <div className="card-body"><p className="muted">None yet.</p></div> : (
            <div className="table-wrap">
              <div className="table-scroll">
                <table className="responsive">
                  <thead><tr><th>Type</th><th>Days per year</th><th>Carry forward (max)</th><th>Order</th><th>Offered</th><th><span className="sr-only">Save</span></th></tr></thead>
                  <tbody>
                    {policies.map((p) => {
                      const f = `t-${p.id}`;
                      return (
                        <tr key={p.id}>
                          <td className="primary" data-label="Type"><b>{p.name}</b>{p.name === "Unpaid" && <span className="sub-line muted">Approved Unpaid leave reduces pay on payslips.</span>}</td>
                          <td data-label="Days per year"><input form={f} name="annualDays" aria-label={`${p.name}: days per year (blank for no limit)`} inputMode="numeric" defaultValue={p.annualDays ?? ""} placeholder="No limit" size={6} /></td>
                          <td data-label="Carry forward"><input form={f} name="carryForwardMax" aria-label={`${p.name}: most days carried forward`} inputMode="numeric" defaultValue={p.carryForwardMax} size={6} /></td>
                          <td data-label="Order"><input form={f} name="sortOrder" aria-label={`${p.name}: order in the list`} inputMode="numeric" defaultValue={p.sortOrder} size={4} /></td>
                          <td data-label="Offered"><label className="check"><input form={f} type="checkbox" name="active" defaultChecked={p.active} /> Offered</label></td>
                          <td><form id={f} action={updateLeaveType}><input type="hidden" name="id" value={p.id} /><SubmitButton className="quiet sm">Save</SubmitButton></form></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="n-h">
          <div className="card-head"><h2 id="n-h">Add a leave type</h2></div>
          <div className="card-body">
            <form action={createLeaveType} className="form-narrow">
              <div className="form-grid">
                <Field id="name" label="Name" required hint={`For example Casual, Sick, Earned, Unpaid. Max ${MAX_TYPE_NAME} characters. It can't be renamed later.`}>
                  <input id="name" name="name" required maxLength={MAX_TYPE_NAME} />
                </Field>
                <Field id="annualDays" label="Days per year" hint={`0 to ${MAX_QUOTA}. Leave blank for no limit (for example Unpaid).`}>
                  <input id="annualDays" name="annualDays" inputMode="numeric" />
                </Field>
                <Field id="carryForwardMax" label="Carry forward, at most" hint="Unused days moved into next year. 0 for none.">
                  <input id="carryForwardMax" name="carryForwardMax" inputMode="numeric" defaultValue="0" />
                </Field>
                <Field id="sortOrder" label="Order" hint="Lower numbers come first in the list.">
                  <input id="sortOrder" name="sortOrder" inputMode="numeric" defaultValue="0" />
                </Field>
              </div>
              <div className="btn-row"><SubmitButton>Add leave type</SubmitButton></div>
            </form>
            <p className="muted">Someone who joins during the year gets the full quota. The HR head can lower or raise one person&apos;s balance with a reason on <Link href="/leave/balances">Leave balances</Link>.</p>
          </div>
        </section>

        <section className="card" aria-labelledby="d-h">
          <div className="card-head"><h2 id="d-h">How leave days are counted</h2></div>
          <div className="card-body">
            <form action={setDayCount}>
              <fieldset className="radio-list">
                <legend className="sr-only">Day count</legend>
                {DAY_COUNTS.map((d) => (
                  <label key={d} className="check"><input type="radio" name="dayCount" value={d} defaultChecked={d === dayCount} /> {DAY_COUNT_LABEL[d]}</label>
                ))}
              </fieldset>
              <p className="muted">This applies to every balance, including past requests, the moment you save. It does not change payslips.</p>
              <div className="btn-row"><SubmitButton className="btn ghost">Save day count</SubmitButton></div>
            </form>
          </div>
        </section>
      </div>
    </Shell>
  );
}
