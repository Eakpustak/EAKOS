import Link from "next/link";
import { notFound } from "next/navigation";
import { Bell, BellOff, Save, UserMinus, UserCheck } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { MembershipEditor } from "@/lib/membership-editor";
import { Flash } from "@/lib/task-ui";
import { Alert, Avatar, DepartmentTags, Field, PageHeader } from "@/lib/ui";
import { offboardPerson, reactivatePerson, resetTwoStep, signOutPerson, updateMemberships, updateProfile } from "../actions";
import { OFFBOARD_REASONS, OFFBOARD_REASON_LABEL, describeWork, needsTakeover, offboardReasonLabel, totalWork } from "@/lib/offboarding";
import { loadOpenRecords, loadOpenWork } from "@/lib/offboarding-server";
import { fmtDateTime } from "@/lib/tasks";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Person" };

export default async function ManagePerson(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const admin = await requireAdmin();
  const [person, departments] = await Promise.all([
    db.user.findUnique({
      where: { id: params.id },
      select: {
        id: true, displayName: true, email: true, designation: true, totpEnabledAt: true, joinedOn: true, status: true, systemRole: true, emailNotifications: true, offboardedAt: true, offboardReason: true, offboardNote: true,
        memberships: { select: { departmentId: true, type: true, isPrimary: true, department: { select: { name: true } } } },
      },
    }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  if (!person) notFound();
  const active = person.status === "ACTIVE";
  const isSelf = person.id === admin.id;
  // Only for someone who can still be offboarded: what open work they hold, and who could take it over.
  const canOffboard = active && !isSelf;
  const work = canOffboard ? await loadOpenWork(person.id) : null;
  const records = canOffboard ? await loadOpenRecords(person.id) : null;
  const colleagues = canOffboard
    ? await db.user.findMany({ where: { status: "ACTIVE", id: { not: person.id } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true, memberships: { select: { department: { select: { name: true } } } } } })
    : [];

  return (
    <Shell>
      <PageHeader
        title={person.displayName}
        crumbs={[{ label: "Administration" }, { label: "Manage people", href: "/admin/users" }, { label: person.displayName }]}
        description="A person can belong to several departments, with one primary. Being head of a department lets them approve its requests and see its tasks; plain members do not see other people's work."
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="layout-2">
        <div className="stack">
        <section className="card" aria-labelledby="profile-h">
          <div className="card-head"><h2 id="profile-h">Profile</h2></div>
          <div className="card-body">
            <form action={updateProfile}>
              <input type="hidden" name="id" value={person.id} />
              <div className="filters" style={{ padding: 0, margin: 0 }}>
                <div className="field" style={{ maxWidth: "none" }}><label htmlFor="designation">Designation</label>
                  <input id="designation" name="designation" maxLength={80} defaultValue={person.designation ?? ""} placeholder="e.g. Sales Executive" /></div>
                <div className="field"><label htmlFor="joinedOn">Joining date</label>
                  <input id="joinedOn" name="joinedOn" type="date" defaultValue={person.joinedOn?.toISOString().slice(0, 10) ?? ""} /></div>
              </div>
              <div className="btn-row"><SubmitButton><Save className="ic" aria-hidden="true" />Save profile</SubmitButton></div>
            </form>
          </div>
        </section>
        <section className="card" aria-labelledby="dept-h">
          <div className="card-head"><h2 id="dept-h">Departments</h2></div>
          <div className="card-body">
            <form action={updateMemberships}>
              <input type="hidden" name="id" value={person.id} />
              <MembershipEditor departments={departments} initial={person.memberships.map((m) => ({ departmentId: m.departmentId, type: m.type, isPrimary: m.isPrimary }))} />
              <div className="btn-row">
                <SubmitButton ><Save className="ic" aria-hidden="true" />Save departments</SubmitButton>
                <Link className="btn quiet" href="/admin/users">Back to people</Link>
              </div>
            </form>
          </div>
        </section>
        {active && !isSelf && work && (
          <section className="card" aria-labelledby="off-h">
            <div className="card-head"><h2 id="off-h">Offboard: remove all access</h2></div>
            <div className="card-body">
              <Alert kind="info">Use this when {person.displayName} resigns, is fired or their contract ends. They are signed out at once, their password is erased, their departments and any head or administrator role are removed, and emails to them stop. Everything they created stays; nothing is deleted. This cannot be undone from here (you can reactivate them later, with a new password).</Alert>
              <p style={{ margin: "1rem 0 0" }}>
                <b>Open work they hold:</b> {totalWork(work) === 0 ? "none." : `${describeWork(work)}.`}
              </p>
              {records && records.rows.length > 0 && (
                <details className="mt-2">
                  <summary>Deals, handovers and projects that will move</summary>
                  <ul className="list" aria-label="Records that will move">
                    {records.rows.map((r) => <li key={`${r.kind}-${r.ref}`}><div className="grow"><b className="num">{r.ref}</b> <span className="muted">{r.kind} · {r.detail}</span></div></li>)}
                  </ul>
                  {records.more > 0 && <p className="muted">and {records.more} more. Each gets a history line and the new person is told; the heads of Sales, Technology and the other departments can hand any of them on later.</p>}
                  {records.more === 0 && <p className="muted">Each gets a history line and the new person is told. No client names are shown here: the Administrator role does not open deals.</p>}
                </details>
              )}
              <form action={offboardPerson} className="action-block mt-4">
                <input type="hidden" name="id" value={person.id} />
                <div className="form-grid">
                  <Field id="reason" label="Why are they leaving?" required>
                    <select id="reason" name="reason" required defaultValue=""><option value="" disabled>Choose…</option>{OFFBOARD_REASONS.map((r) => <option key={r} value={r}>{OFFBOARD_REASON_LABEL[r]}</option>)}</select>
                  </Field>
                  <Field id="takeoverId" label={needsTakeover(work) ? "Who takes over their work?" : "Who takes over their work? (optional)"} required={needsTakeover(work)} hint="Tasks, leads, projects, checklist items and handovers move to this person. Incidents, service requests and asset ownership become unassigned.">
                    <select id="takeoverId" name="takeoverId" required={needsTakeover(work)} defaultValue=""><option value="">{needsTakeover(work) ? "Choose…" : "Nobody"}</option>{colleagues.map((c) => <option key={c.id} value={c.id}>{c.displayName}{c.memberships.length ? ` (${c.memberships.map((m) => m.department.name).join(", ")})` : ""}</option>)}</select>
                  </Field>
                  <div className="full"><Field id="note" label="Note (optional, kept in their record)"><textarea id="note" name="note" rows={2} maxLength={500} /></Field></div>
                  <div className="full"><Field id="confirmEmail" label={`Type ${person.email} to confirm`} required><input id="confirmEmail" name="confirmEmail" type="email" required autoComplete="off" placeholder={person.email} /></Field></div>
                </div>
                <div className="btn-row"><SubmitButton className="danger" pendingLabel="Removing access…"><UserMinus className="ic" aria-hidden="true" />Offboard and remove all access</SubmitButton></div>
              </form>
            </div>
          </section>
        )}
        {!active && (
          <section className="card" aria-labelledby="re-h">
            <div className="card-head"><h2 id="re-h">Access removed</h2></div>
            <div className="card-body">
              <p className="mt-0">
                {person.offboardedAt
                  ? <>Offboarded on {fmtDateTime(person.offboardedAt)} ({offboardReasonLabel(person.offboardReason)}).{person.offboardNote ? ` Note: “${person.offboardNote}”` : ""}</>
                  : "This account is deactivated."} They cannot sign in or open anything.
              </p>
              <form action={reactivatePerson} className="action-block">
                <input type="hidden" name="id" value={person.id} />
                <Field id="re-password" label="New temporary password" required hint="At least 10 characters. They must replace it when they sign in. Add their departments afterwards."><input id="re-password" name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
                <div className="btn-row"><SubmitButton className="quiet" pendingLabel="Reactivating…"><UserCheck className="ic" aria-hidden="true" />Reactivate this person</SubmitButton></div>
              </form>
            </div>
          </section>
        )}
        </div>

        <aside className="stack" aria-label="Person summary">
          <div className="card">
            <div className="card-body">
              <div className="person-hero">
                <Avatar name={person.displayName} size="lg" />
                <div><b>{person.displayName}</b><span className="muted">{person.email}</span></div>
              </div>
              <dl className="props" style={{ marginTop: "1.1rem" }}>
                <div><dt>Role</dt><dd>{person.systemRole === "ADMIN" ? "Administrator" : "Member"}</dd></div>
                <div><dt>Status</dt><dd>{person.status === "ACTIVE" ? <span className="badge ok">Active</span> : <span className="badge off">Deactivated</span>}</dd></div>
                <div><dt>Current departments</dt><dd><DepartmentTags memberships={person.memberships} /></dd></div>
                <div>
                  <dt>Email notifications</dt>
                  <dd>{person.emailNotifications
                    ? <span className="inline-ic"><Bell className="ic" aria-hidden="true" /> On</span>
                    : <span className="inline-ic muted"><BellOff className="ic" aria-hidden="true" /> Off (their choice)</span>}</dd>
                </div>
                <div><dt>Two-step sign-in</dt><dd>{person.totpEnabledAt ? <span className="badge ok">On</span> : <span className="muted">Off</span>}</dd></div>
              </dl>
              {active && !isSelf && (
                <form className="mt-3" action={signOutPerson}>
                  <input type="hidden" name="id" value={person.id} />
                  <p className="hint">Lost or stolen device? If someone may know the password too, reset it instead.</p>
                  <ConfirmSubmit danger buttonClass="quiet danger-text" label="Sign out on all devices" title={`Sign out ${person.displayName}?`} message="They are signed out on every device and lose anything not saved. They can sign in again with their password, and they are told." confirmLabel="Sign them out" />
                </form>
              )}
              {person.totpEnabledAt && !isSelf && (
                <form className="mt-3" action={resetTwoStep}>
                  <input type="hidden" name="id" value={person.id} />
                  <p className="hint">Lost their phone and recovery codes? Check it really is them first (in person or by phone), then:</p>
                  <SubmitButton className="quiet danger-text">Turn off their two-step sign-in</SubmitButton>
                </form>
              )}
            </div>
          </div>
        </aside>
      </div>
    </Shell>
  );
}
