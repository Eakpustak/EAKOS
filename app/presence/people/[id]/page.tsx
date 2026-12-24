import { redirect } from "next/navigation";
import { Activity } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { EmptyState, PageHeader } from "@/lib/ui";
import { fmtDateTime, todayStr } from "@/lib/tasks";
import { activeShare, dayLabel, formatDuration, maySeePresenceOf, statusOf } from "@/lib/presence";
import { auditView, readPerson } from "@/lib/presence-server";
import { LastSeen, PresenceBadge, PresenceNotice, fmtClock } from "@/lib/presence-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activity" };

export default async function PersonActivity(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const own = params.id === user.id;
  // Who this is about, and which departments they are in: only what the access rule needs, read before the rule is applied.
  const subject = await db.user.findUnique({ where: { id: params.id }, select: { id: true, displayName: true, designation: true, memberships: { select: { departmentId: true, department: { select: { name: true } } } } } });
  // A missing person and a forbidden one look the same to the caller.
  if (!subject || !maySeePresenceOf(user, subject)) {
    if (subject) await auditView(user.id, "presence.view_person", params.id, "denied");
    redirect(can(user, "people.presence.read") ? "/presence" : `/presence/people/${encodeURIComponent(user.id)}`);
  }
  if (!own) await auditView(user.id, "presence.view_person", subject.id);

  const today = todayStr();
  const now = new Date();
  const { days, status, rows, logins, leave } = await readPerson(subject.id, today);
  const live = statusOf(status, now);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const leaveOn = (day: string) => leave.find((l) => l.startDate.toISOString().slice(0, 10) <= day && l.endDate.toISOString().slice(0, 10) >= day)?.leaveType ?? null;
  const depts = subject.memberships.map((m) => m.department.name).join(", ");

  return (
    <Shell>
      <PageHeader
        title={own ? "My activity" : `${subject.displayName}: activity`}
        description={[own ? null : subject.designation, depts || null].filter(Boolean).join(" · ") || undefined}
        crumbs={own ? undefined : [{ label: "Team activity", href: "/presence" }, { label: subject.displayName }]}
      />
      <PresenceNotice own={own} />

      <div className="stats" style={{ margin: "1rem 0" }}>
        <div className="stat"><span className="stat-top">Right now</span><span className="stat-num" style={{ fontSize: "1.1rem" }}><PresenceBadge status={live} /></span></div>
        <div className="stat"><span className="stat-top">Last seen</span><span className="stat-num" style={{ fontSize: "1.1rem" }}><LastSeen at={status?.lastSeenAt} now={now} /></span></div>
        <div className="stat"><span className="stat-top">Last sign-in</span><span className="stat-num" style={{ fontSize: "1.1rem" }}><LastSeen at={status?.lastLoginAt} now={now} /></span></div>
        <div className="stat"><span className="stat-top">Sign-ins recorded</span><span className="stat-num">{status?.loginCount ?? 0}</span><span className="stat-note">Counted from when this feature started</span></div>
      </div>

      <section className="card mb-4" aria-labelledby="days-h">
        <div className="card-head"><h2 id="days-h">Last 14 days</h2></div>
        {rows.length === 0 ? (
          <EmptyState icon={Activity} title="Nothing recorded yet">Time is recorded while the portal is open in a browser. It will appear here from the next time {own ? "you use" : "they use"} it.</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Day</th><th>First seen</th><th>Last seen</th><th className="num">Active</th><th className="num">Away</th><th className="num">Active share</th><th>Note</th></tr></thead>
              <tbody>
                {days.map((d) => {
                  const r = byDay.get(d);
                  const l = leaveOn(d);
                  const share = r ? activeShare(r) : null;
                  return (
                    <tr key={d}>
                      <td className="primary">{dayLabel(d)}{d === today && <span className="sub-line">Today</span>}</td>
                      <td data-label="First seen">{r ? fmtClock(r.firstSeenAt) : <span className="muted">—</span>}</td>
                      <td data-label="Last seen">{r ? fmtClock(r.lastSeenAt) : <span className="muted">—</span>}</td>
                      <td data-label="Active" className="num">{r ? formatDuration(r.activeSeconds) : "—"}</td>
                      <td data-label="Away" className="num">{r ? formatDuration(r.awaySeconds) : "—"}</td>
                      <td data-label="Active share" className="num">{share === null ? "—" : `${share}%`}</td>
                      <td data-label="Note">{l ? <><PresenceBadge status="LEAVE" /> <span className="sub-line">{l}</span></> : !r ? <span className="muted">Not seen</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="logins-h">
        <div className="card-head"><h2 id="logins-h">Recent sign-ins</h2></div>
        {logins.length === 0 ? (
          <div className="card-body"><span className="muted">No sign-ins recorded.</span></div>
        ) : (
          <ul className="card-body" style={{ margin: 0, paddingLeft: "2.25rem" }}>
            {logins.map((t) => <li key={t.toISOString()}><time dateTime={t.toISOString()}>{fmtDateTime(t)}</time></li>)}
          </ul>
        )}
      </section>
    </Shell>
  );
}
