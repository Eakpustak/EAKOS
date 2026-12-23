import Link from "next/link";
import { Plus, Radio } from "lucide-react";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { ConfirmSubmit } from "@/lib/confirm";
import { SubmitButton } from "@/lib/submit-button";
import { Segmented, listHref, param } from "@/lib/list-ui";
import { canEditPulse, canWritePulse, categoryLabel, isLive, isPulseAdmin, manageablePulseWhere, type PulseStatus } from "@/lib/pulse";
import { isPulseContributor } from "@/lib/pulse-server";
import { PulseStatusBadge } from "@/lib/pulse-ui";
import { fmtDate } from "@/lib/tasks";
import { actOnPulse, addContributor, removeContributor } from "../actions";

export const dynamic = "force-dynamic";
const TABS: { key: string; label: string; status: PulseStatus }[] = [
  { key: "review", label: "Needs review", status: "IN_REVIEW" }, { key: "draft", label: "Drafts", status: "DRAFT" },
  { key: "scheduled", label: "Scheduled", status: "SCHEDULED" }, { key: "published", label: "Published", status: "PUBLISHED" },
  { key: "archived", label: "Archived", status: "ARCHIVED" },
];

function ActionButton({ id, action, label, quiet = true }: { id: string; action: string; label: string; quiet?: boolean }) {
  return (
    <form action={actOnPulse}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton name="action" value={action} className={quiet ? "quiet sm" : "sm"}>{label}</SubmitButton>
    </form>
  );
}

/** The writer's workspace. The Administrator sees every update and controls contributors; a contributor sees only their own. */
export default async function ManagePulse(
  props: { searchParams: Promise<Record<string, string | string[] | undefined>> }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const contributor = await isPulseContributor(user.id);
  if (!canWritePulse(user, contributor)) redirect("/pulse");
  const admin = isPulseAdmin(user);
  const base = manageablePulseWhere(user, contributor);
  const [counts, contributors] = await Promise.all([
    db.pulseUpdate.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    can(user, "admin.pulse.manage")
      ? db.pulseContributor.findMany({ orderBy: { createdAt: "asc" }, select: { user: { select: { id: true, displayName: true } } } })
      : Promise.resolve([]),
  ]);
  const n = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  const wanted = param(searchParams.tab);
  // Open on what needs attention: the Administrator on review, a contributor on drafts.
  const tab = TABS.find((t) => t.key === wanted) ?? (admin && n("IN_REVIEW") > 0 ? TABS[0] : n("DRAFT") > 0 || !admin ? TABS[1] : TABS[3]);
  const rows = await db.pulseUpdate.findMany({
    where: { AND: [base, { status: tab.status }] }, orderBy: [{ updatedAt: "desc" }], take: 100,
    select: { id: true, title: true, category: true, status: true, eventAt: true, publishAt: true, authorId: true, author: { select: { displayName: true } }, sourceKey: true },
  });
  const now = new Date();
  const candidates = can(user, "admin.pulse.manage")
    ? await db.user.findMany({ where: { status: "ACTIVE", pulseContributor: null, systemRole: { not: "ADMIN" } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } })
    : [];
  return (
    <Shell>
      <PageHeader title={admin ? "Manage Company Pulse" : "My company updates"} crumbs={[{ label: "Company Pulse", href: "/pulse" }, { label: "Manage" }]}
        description={admin ? "Review, publish, schedule and archive company updates, and choose who may draft them." : "Draft updates and send them to the Administrator for review. Only the Administrator publishes."}
        actions={<Link className="btn" href="/pulse/new"><Plus className="ic" aria-hidden="true" />New update</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Update state" items={TABS.map((t) => ({ label: `${t.label} (${n(t.status)})`, href: listHref("/pulse/manage", { tab: t.key }), active: t.key === tab.key }))} />
      <div className="table-wrap" style={{ marginTop: ".9rem" }}>
        {rows.length === 0 ? <EmptyState icon={Radio} title="Nothing here">{tab.key === "review" ? "No updates are waiting for review." : "No updates in this state."}</EmptyState> : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Update</th><th>Status</th><th>Date</th><th>Author</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const editable = canEditPulse(user, contributor, r);
                  const mine = r.authorId === user.id;
                  return (
                    <tr key={r.id}>
                      <td className="primary">
                        {editable ? <Link className="row-link" href={`/pulse/${r.id}`}>{r.title}</Link> : r.title}
                        <span className="sub-line muted">{categoryLabel(r.category)}{r.sourceKey ? " · suggested from a project" : ""}</span>
                      </td>
                      <td data-label="Status">
                        <PulseStatusBadge status={r.status} live={isLive(r, now)} />
                        {r.status === "SCHEDULED" && r.publishAt && <span className="sub-line muted">{fmtDate(r.publishAt)}</span>}
                      </td>
                      <td data-label="Date" className="num">{fmtDate(r.eventAt)}</td>
                      <td data-label="Author"><Person name={r.author.displayName} /></td>
                      <td data-label="Actions">
                        <div className="row-actions">
                          {editable && <Link className="btn quiet sm" href={`/pulse/${r.id}`}>Edit</Link>}
                          {r.status === "DRAFT" && (mine || admin) && <ActionButton id={r.id} action="submit" label="Send for review" />}
                          {r.status === "IN_REVIEW" && (mine || admin) && <ActionButton id={r.id} action="withdraw" label="Back to draft" />}
                          {admin && ["DRAFT", "IN_REVIEW", "SCHEDULED"].includes(r.status) && <ActionButton id={r.id} action="publish" label="Publish" quiet={false} />}
                          {admin && ["PUBLISHED", "SCHEDULED"].includes(r.status) && (
                            <form action={actOnPulse}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="unpublish" />
                              <ConfirmSubmit label="Take down" title="Take this update down?" message="It disappears from Company Pulse for everyone and becomes a draft again." confirmLabel="Take down" />
                            </form>
                          )}
                          {admin && r.status !== "ARCHIVED" && (
                            <form action={actOnPulse}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="archive" />
                              <ConfirmSubmit label="Archive" title="Archive this update?" message="It is hidden from Company Pulse. You can restore it later as a draft." confirmLabel="Archive" danger />
                            </form>
                          )}
                          {admin && r.status === "ARCHIVED" && <ActionButton id={r.id} action="restore" label="Restore" />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {can(user, "admin.pulse.manage") && (
        <section className="card" aria-labelledby="contrib-h" style={{ marginTop: "1.5rem" }}>
          <div className="card-head"><h2 id="contrib-h">Contributors</h2></div>
          <div className="card-body">
            <p className="muted">Contributors can draft and edit their own updates and send them for review. They can never publish, schedule or archive.</p>
            {contributors.length === 0 ? <p className="muted">Nobody has been chosen yet.</p> : (
              <ul className="list">
                {contributors.map((c) => (
                  <li key={c.user.id}>
                    <div className="grow"><Person name={c.user.displayName} /></div>
                    <form action={removeContributor}><input type="hidden" name="userId" value={c.user.id} />
                      <ConfirmSubmit label="Remove" title={`Remove ${c.user.displayName}?`} message="They can no longer draft company updates. Updates they already wrote stay." confirmLabel="Remove" danger />
                    </form>
                  </li>
                ))}
              </ul>
            )}
            {candidates.length > 0 && (
              <form action={addContributor} className="inline-form" style={{ marginTop: "1rem" }}>
                <Field id="contrib-user" label="Add a contributor">
                  <select id="contrib-user" name="userId" required defaultValue="">
                    <option value="" disabled>Choose a person</option>
                    {candidates.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                  </select>
                </Field>
                <SubmitButton>Add contributor</SubmitButton>
              </form>
            )}
          </div>
        </section>
      )}
    </Shell>
  );
}
