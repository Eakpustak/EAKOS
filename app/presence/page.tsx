import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { todayStr } from "@/lib/tasks";
import {
  activeShare, addDays, averageActiveSeconds, dayLabel, formatDuration, lastDays, pickDay, presenceScope, statusOf,
} from "@/lib/presence";
import { auditView, readTeam } from "@/lib/presence-server";
import { AutoRefresh } from "@/lib/presence-client";
import { LastSeen, PresenceBadge, PresenceNotice, fmtClock } from "@/lib/presence-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team activity" };
type SP = Record<string, string | string[] | undefined>;

export default async function TeamActivity(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  // Everyone who leads nothing has one place to look: their own record. The gate comes before any query.
  if (!can(user, "people.presence.read")) redirect(`/presence/people/${encodeURIComponent(user.id)}`);

  const today = todayStr();
  const day = pickDay(param(searchParams.day, 10), today);
  const isToday = day === today;
  const scope = presenceScope(user);
  const departments = await db.department.findMany({ where: scope.all ? {} : { id: { in: scope.departmentIds } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const wanted = param(searchParams.dept, 40);
  const departmentId = departments.some((d) => d.id === wanted) ? wanted : "";

  await auditView(user.id, "presence.view_team", null);
  const { people, onLeave } = await readTeam(user, day, departmentId);
  const now = new Date();
  const week = lastDays(day, 7);

  const rows = people.map((p) => {
    const dayRow = p.presenceDays.find((r) => r.day === day) ?? null;
    const live = isToday ? statusOf(p.presenceStatus, now) : null;
    return { p, dayRow, live, leave: onLeave.get(p.id) ?? null, avg: averageActiveSeconds(p.presenceDays, week) };
  });
  const count = (s: string) => rows.filter((r) => r.live === s).length;
  const seenThatDay = rows.filter((r) => r.dayRow).length;

  return (
    <Shell>
      {isToday && <AutoRefresh seconds={60} />}
      <PageHeader title="Team activity" description={scope.all ? "Everyone in the company. Time with the portal open and in use." : "The people in the departments you lead. Time with the portal open and in use."} />
      <PresenceNotice own={false} />

      <form method="get" action="/presence" className="filters card" aria-label="Choose a day and department">
        <Field id="day" label="Day"><input id="day" name="day" type="date" max={today} min={addDays(today, -180)} defaultValue={day} /></Field>
        {departments.length > 1 && (
          <Field id="dept" label="Department">
            <select id="dept" name="dept" defaultValue={departmentId}><option value="">{scope.all ? "Everyone" : "All my departments"}</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </Field>
        )}
        <div className="btn-row"><SubmitButton className="btn">Show</SubmitButton>{(!isToday || departmentId) && <Link className="btn quiet" href="/presence">Today, everyone</Link>}</div>
      </form>

      <div className="stats" style={{ margin: "1rem 0" }}>
        {isToday ? (
          <>
            <div className="stat"><span className="stat-top">Active now</span><span className="stat-num">{count("ACTIVE")}</span></div>
            <div className="stat"><span className="stat-top">Away</span><span className="stat-num">{count("AWAY")}</span></div>
            <div className="stat"><span className="stat-top">Offline</span><span className="stat-num">{count("OFFLINE")}</span><span className="stat-note">{rows.filter((r) => r.live === "OFFLINE" && r.leave).length} of them on approved leave</span></div>
          </>
        ) : (
          <>
            <div className="stat"><span className="stat-top">Seen on {dayLabel(day)}</span><span className="stat-num">{seenThatDay}</span></div>
            <div className="stat"><span className="stat-top">Not seen</span><span className="stat-num">{rows.length - seenThatDay}</span><span className="stat-note">{rows.filter((r) => !r.dayRow && r.leave).length} of them on approved leave</span></div>
          </>
        )}
      </div>

      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyState icon={Activity} title="No people to show">There is nobody in this view.</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Person</th><th>{isToday ? "Status" : "Day"}</th><th>First seen</th><th>Last seen</th><th className="num">Active</th><th className="num">Away</th><th className="num">Active share</th><th className="num">7-day average active</th><th>Last sign-in</th></tr></thead>
              <tbody>
                {rows.map(({ p, dayRow, live, leave, avg }) => {
                  const share = dayRow ? activeShare(dayRow) : null;
                  const depts = p.memberships.map((m) => m.department.name).join(", ");
                  return (
                    <tr key={p.id}>
                      <td className="primary"><Link className="row-link" href={`/presence/people/${p.id}`}><Person name={p.displayName} sub={depts || undefined} /></Link></td>
                      <td data-label="Status">
                        {live ? <PresenceBadge status={live} /> : dayRow ? <span>Seen</span> : <span className="muted">Not seen</span>}
                        {leave && <span className="sub-line"><PresenceBadge status="LEAVE" /> {leave}</span>}
                      </td>
                      <td data-label="First seen">{dayRow ? fmtClock(dayRow.firstSeenAt) : <span className="muted">—</span>}</td>
                      <td data-label="Last seen">{isToday ? <LastSeen at={p.presenceStatus?.lastSeenAt} now={now} /> : dayRow ? fmtClock(dayRow.lastSeenAt) : <span className="muted">—</span>}</td>
                      <td data-label="Active" className="num">{dayRow ? formatDuration(dayRow.activeSeconds) : "—"}</td>
                      <td data-label="Away" className="num">{dayRow ? formatDuration(dayRow.awaySeconds) : "—"}</td>
                      <td data-label="Active share" className="num">{share === null ? "—" : `${share}%`}</td>
                      <td data-label="7-day average active" className="num">{avg === null ? <span className="muted">No data</span> : formatDuration(avg)}</td>
                      <td data-label="Last sign-in"><LastSeen at={p.presenceStatus?.lastLoginAt} now={now} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  );
}
