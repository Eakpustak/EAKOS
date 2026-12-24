import { Shell } from "@/lib/shell";
import { ActionForm } from "@/lib/action-form";
import { requireAdmin } from "@/lib/auth";
import { ACCESS_KIND_LABEL, accessIsLive, AREA_LABEL, COMPANY_AREAS, REASON_MAX, type CompanyArea } from "@/lib/company-access";
import { ConfirmSubmit } from "@/lib/confirm";
import { db } from "@/lib/db";
import { param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { Flash } from "@/lib/task-ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { Field, PageHeader } from "@/lib/ui";
import { endAccess, giveAccess } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Founders and advisors" };

export default async function CompanyAccessAdmin(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const admin = await requireAdmin(), today = todayStr();
  const [grants, people] = await Promise.all([
    db.companyAccess.findMany({ where: { revokedAt: null }, orderBy: { createdAt: "desc" }, take: 100, include: { user: { select: { displayName: true } }, grantedBy: { select: { displayName: true } } } }),
    db.user.findMany({ where: { status: "ACTIVE", id: { not: admin.id } }, orderBy: { displayName: "asc" }, take: 500, select: { id: true, displayName: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Founders and advisors" crumbs={[{ label: "Administration" }, { label: "Founders and advisors" }]}
        description="Who may open the company overview. It is read-only and opens nothing else: no salaries, HR files or finance records." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stack">
        <section className="card" aria-labelledby="now-h">
          <div className="card-head"><h2 id="now-h">Who has access</h2></div>
          <ul className="list">
            {grants.map((g) => (
              <li key={g.id}>
                <div className="grow"><b>{g.user.displayName}</b> <span className={accessIsLive(g, today) ? "badge ok" : "badge off"}>{accessIsLive(g, today) ? ACCESS_KIND_LABEL[g.kind] : "Ended"}</span>
                  <span className="sub-line muted">{g.areas.map((a) => AREA_LABEL[a as CompanyArea]).join(", ")} · {g.endsOn ? `until ${fmtDate(g.endsOn)}` : "no end date"} · given by {g.grantedBy.displayName}: {g.reason}</span></div>
                <form action={endAccess}><input type="hidden" name="id" value={g.id} /><ConfirmSubmit danger label="End access" title="End this access?" message="They can no longer open the company overview. Everything else they can do stays the same." confirmLabel="End access" /></form>
              </li>
            ))}
            {grants.length === 0 && <li className="muted">Nobody yet.</li>}
          </ul>
        </section>
        <ActionForm action={giveAccess} className="panel form-narrow">
          <h2>Give access</h2>
          <div className="form-grid">
            <Field id="userId" label="Person" required hint="You cannot choose yourself. This replaces any access they already have."><select id="userId" name="userId" required defaultValue=""><option value="" disabled>Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></Field>
            <Field id="kind" label="As" required><select id="kind" name="kind" required defaultValue="ADVISOR"><option value="ADVISOR">Advisor</option><option value="FOUNDER">Founder</option></select></Field>
            <fieldset className="full"><legend>Areas for an advisor</legend>
              {COMPANY_AREAS.map((a) => <label key={a} className="check"><input type="checkbox" name="areas" value={a} /><span>{AREA_LABEL[a]}</span></label>)}
              <p className="hint">A founder always sees all three. An advisor sees no client names or deal values.</p>
            </fieldset>
            <Field id="endsOn" label="Last day" hint="Needed for an advisor. Optional for a founder."><input id="endsOn" name="endsOn" type="date" min={today} /></Field>
            <div className="full"><Field id="reason" label="Why" required><input id="reason" name="reason" maxLength={REASON_MAX} minLength={3} required /></Field></div>
          </div>
          <div className="btn-row"><SubmitButton>Give access</SubmitButton></div>
        </ActionForm>
      </div>
    </Shell>
  );
}
