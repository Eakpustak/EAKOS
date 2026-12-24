import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, Building2, CalendarClock, CheckCircle2, Clock, FolderKanban, HandHelping, ListTodo, Radio, Receipt, TrendingUp, UserCheck, Users } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, todayStr, visibleTaskWhere, OPEN_STATUSES, parseDueDate } from "@/lib/tasks";
import { EmptyState, PageHeader } from "@/lib/ui";
import { loadMyWork } from "@/lib/my-work-server";
import { loadHome } from "@/lib/home-server";
import { MyWorkSection, RoleBlocks } from "@/lib/home-ui";
import { OPEN_LEAD_STAGES, outstandingLabel, severeNote, visibleWidgets } from "@/lib/dashboard";
import { loadQueueCounts } from "@/lib/approvals-server";
import { Flash } from "@/lib/task-ui";
import { param } from "@/lib/list-ui";
import { visibleProjectWhere, OPEN_PROJECT_STATUSES } from "@/lib/projects";
import { visibleLeadWhere } from "@/lib/leads";
import { untilLabel } from "@/lib/holidays";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";
import { notificationPath } from "@/lib/notification-link";
import { isUnresolved } from "@/lib/incidents";
import { fmtDateTime } from "@/lib/tasks";
import { headDepartmentIdsOf } from "@/lib/assignment";
import { groupFeed, livePulseWhere } from "@/lib/pulse";
import { PulseFeed } from "@/lib/pulse-ui";
import { can } from "@/lib/permissions";
import { unreadCount } from "@/lib/shell-counts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Home" };

function Tile({ href, icon: Icon, label, value, note, tone }: { href: string; icon: typeof ListTodo; label: string; value: string | number; note?: string; tone?: "warn" | "bad" }) {
  return (
    <Link href={href} className={`stat${tone ? ` ${tone}` : ""}`}>
      <span className="stat-top">{label}<Icon className="ic" aria-hidden="true" /></span>
      <span className="stat-num">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </Link>
  );
}

export default async function Home(
  props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }
) {
  const searchParams = (await props.searchParams) ?? {};
  const user = await requireUser();
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const weekEnd = new Date(todayDate.getTime() + 7 * 86_400_000);
  const mine = { AND: [visibleTaskWhere(user), { assigneeId: user.id }] };
  const open = { ...mine, AND: [...mine.AND, { status: { in: [...OPEN_STATUSES] } }] };

  const now = new Date();
  // Everything below depends only on the viewer and today, so it is fetched in ONE parallel round
  // (it used to be seven rounds in a row, each waiting for the one before).
  const headIds = headDepartmentIdsOf(user);
  const isAdmin = can(user, "admin.pulse.manage");
  const mainP = Promise.all([loadMyWork(user, now), loadHome(user, now)]);
  const countsP = Promise.all([
    db.task.count({ where: open }),
    db.task.count({ where: { AND: [...open.AND, { dueAt: { lt: todayDate } }] } }),
    db.task.count({ where: { AND: [...open.AND, { dueAt: { gte: todayDate, lte: weekEnd } }] } }),
    db.task.count({ where: { AND: [...mine.AND, { status: "BLOCKED" }] } }),
    db.handover.count({ where: { receiverId: user.id, status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } } }),
    unreadCount(user.id),
  ]);

  // Same counts as the sidebar badge and /approvals (one set of queries per request).
  const queueCountsP = loadQueueCounts(user);

  // Department head: what arrived for the department. Company tiles, the admin workload table, Pulse, holidays and
  // recent activity stream in below (P3), so they never hold back what needs the viewer.
  const deptP = Promise.all([
    headIds.length ? db.task.count({ where: { departmentId: { in: headIds }, status: { in: [...OPEN_STATUSES] }, assigneeId: user.id } }) : Promise.resolve(0),
    headIds.length ? db.task.count({ where: { departmentId: { in: headIds }, status: { in: [...OPEN_STATUSES] }, dueAt: { lt: todayDate } } }) : Promise.resolve(0),
  ]);

  const [[myWork, home], [openN, overdueN, weekN, blockedN, handoverN, unreadN], { queues, counts: queueCounts }, [toAssign, deptOverdue]] =
    await Promise.all([mainP, countsP, queueCountsP, deptP]);

  const decisionsTotal = queueCounts.reduce((a, b) => a + b, 0);

  return (
    <Shell>
      {/* B5: ordered by urgency. What needs you, what waits on your decision, your role and department, then the numbers. */}
      <PageHeader title="My work" description={`Hello ${user.displayName.split(" ")[0]}. Here is what needs you today.`} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />

      <MyWorkSection items={myWork.items} failed={myWork.failed} today={today} />

      {queues.length > 0 && (
        <section className="section" aria-labelledby="decide">
          <div className="section-head"><h2 id="decide">Waiting on your decision</h2><Link href="/approvals">Decide in one place</Link></div>
          <div className="stats dash-stats">
            {queues.map((q, i) => <Tile key={q.key} href={q.href} icon={CheckCircle2} label={q.label} value={queueCounts[i]} tone={queueCounts[i] > 0 ? "warn" : undefined} />)}
          </div>
          {decisionsTotal === 0 && <p className="muted">Nothing is waiting for you.</p>}
        </section>
      )}

      <RoleBlocks data={home} now={now} />

      {headIds.length > 0 && (
        <section className="section" aria-labelledby="dept-h">
          <div className="section-head"><h2 id="dept-h">Your department</h2><Link href="/department">Open department</Link></div>
          <div className="stats dash-stats">
            <Tile href="/department" icon={UserCheck} label="Waiting for you to assign" value={toAssign} tone={toAssign > 0 ? "warn" : undefined} />
            <Tile href="/department" icon={AlertTriangle} label="Overdue in department" value={deptOverdue} tone={deptOverdue > 0 ? "bad" : undefined} />
          </div>
        </section>
      )}

      <div className="stats dash-stats">
        <Tile href="/tasks" icon={ListTodo} label="Open tasks" value={openN} note="Assigned to you" />
        <Tile href="/tasks?due=overdue" icon={AlertTriangle} label="Overdue" value={overdueN} tone={overdueN > 0 ? "bad" : undefined} />
        <Tile href="/tasks?due=week" icon={CalendarClock} label="Due in 7 days" value={weekN} />
        <Tile href="/tasks?status=BLOCKED" icon={Clock} label="Blocked" value={blockedN} tone={blockedN > 0 ? "warn" : undefined} />
        <Tile href="/handovers" icon={HandHelping} label="Handovers to answer" value={handoverN} tone={handoverN > 0 ? "warn" : undefined} />
        <Tile href="/notifications" icon={Bell} label="Unread notifications" value={unreadN} />
      </div>

      {/* P3: everything below streams in after the part that needs an answer, each with a skeleton of its own size. */}
      <Suspense fallback={<SectionSkeleton tiles={5} />}><CompanySection user={user} /></Suspense>
      {isAdmin && <Suspense fallback={<SectionSkeleton tiles={2} table />}><AdminSection todayDate={todayDate} /></Suspense>}
      <Suspense fallback={<LowerSkeleton />}><LowerArea userId={user.id} today={today} todayDate={todayDate} /></Suspense>
    </Shell>
  );
}

type Viewer = Awaited<ReturnType<typeof requireUser>>;

/** Same shape and height as the section it stands in for, so nothing jumps when it arrives (P3). */
function SectionSkeleton({ tiles, table }: { tiles: number; table?: boolean }) {
  return (
    <div className="section" aria-hidden="true">
      <div className="skeleton sk-head" />
      <div className="stats dash-stats">{Array.from({ length: tiles }, (_, i) => <div key={i} className="skeleton sk-tile" />)}</div>
      {table && <div className="skeleton sk-panel mt-3" />}
    </div>
  );
}

function LowerSkeleton() {
  return (
    <div className="dash-cols section" aria-hidden="true">
      <div className="skeleton sk-panel m-0" />
      <div className="stack"><div className="skeleton sk-tile" /><div className="skeleton sk-tile" /></div>
    </div>
  );
}

async function CompanySection({ user }: { user: Viewer }) {
  const widgets = visibleWidgets(user);
  const has = (w: string) => (widgets as string[]).includes(w);
  const [people, projects, leads, invoiceGroups, incidents] = await Promise.all([
    db.user.count({ where: { status: "ACTIVE" } }),
    db.project.count({ where: { AND: [visibleProjectWhere(user), { status: { in: [...OPEN_PROJECT_STATUSES] } }] } }),
    has("leads") ? db.lead.count({ where: { AND: [visibleLeadWhere(user), { stage: { in: [...OPEN_LEAD_STAGES] } }] } }) : Promise.resolve(0),
    has("invoices") ? db.financeRecord.groupBy({ by: ["currency"], where: { kind: "INVOICE", status: "OPEN" }, _sum: { amountMinor: true }, _count: { _all: true } }) : Promise.resolve([]),
    has("incidents") ? db.incident.findMany({ where: { status: { notIn: ["RESOLVED", "CLOSED"] } }, select: { status: true, severity: true }, take: 500 }) : Promise.resolve([]),
  ]);
  const unresolved = incidents.filter((i) => isUnresolved(i.status));
  const severe = unresolved.filter((i) => i.severity === "HIGH" || i.severity === "CRITICAL").length;
  return (
    <section className="section" aria-labelledby="company">
      <div className="section-head"><h2 id="company">Company</h2></div>
      <div className="stats dash-stats">
        <Tile href="/directory" icon={Users} label="People" value={people} note="Active employees" />
        <Tile href="/projects" icon={FolderKanban} label="Projects in progress" value={projects} note="Visible to you" />
        {has("leads") && <Tile href="/leads" icon={TrendingUp} label="Open leads" value={leads} />}
        {has("invoices") && <Tile href="/invoices" icon={Receipt} label="Outstanding invoices" value={outstandingLabel(invoiceGroups.map((g) => ({ currency: g.currency, minor: g._sum.amountMinor ?? 0, count: g._count._all })))} />}
        {has("incidents") && <Tile href="/incidents" icon={AlertTriangle} label="Active incidents" value={unresolved.length} note={severeNote(severe)} tone={severe > 0 ? "bad" : undefined} />}
      </div>
    </section>
  );
}

/** Admin only: company-wide counts, no task or project details. */
async function AdminSection({ todayDate }: { todayDate: Date }) {
  const [pulseReview, deptLoad, projectStages, departmentsList, overdueByDept] = await Promise.all([
    db.pulseUpdate.count({ where: { status: "IN_REVIEW" } }),
    db.task.groupBy({ by: ["departmentId"], where: { departmentId: { not: null }, status: { in: [...OPEN_STATUSES] } }, _count: { _all: true } }),
    db.project.groupBy({ by: ["status"], _count: { _all: true } }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.task.groupBy({ by: ["departmentId"], where: { departmentId: { not: null }, status: { in: [...OPEN_STATUSES] }, dueAt: { lt: todayDate } }, _count: { _all: true } }),
  ]);
  const stageN = (st: string) => projectStages.find((g) => g.status === st)?._count._all ?? 0;
  const load = departmentsList.map((d) => ({ id: d.id, name: d.name, open: deptLoad.find((g) => g.departmentId === d.id)?._count._all ?? 0, late: overdueByDept.find((g) => g.departmentId === d.id)?._count._all ?? 0 }))
    .sort((a, b) => b.late - a.late || b.open - a.open).slice(0, 6);
  return (
    <section className="section" aria-labelledby="admin-h">
      <div className="section-head"><h2 id="admin-h">Across the company</h2></div>
      <div className="stats dash-stats">
        <Tile href="/pulse/manage" icon={Radio} label="Updates to publish" value={pulseReview} tone={pulseReview > 0 ? "warn" : undefined} note="Company Pulse" />
        <Tile href="/projects?scope=all" icon={FolderKanban} label="Projects in progress" value={stageN("PLANNING") + stageN("ACTIVE") + stageN("ON_HOLD")} note={`Company-wide · ${stageN("MAINTENANCE")} in maintenance`} />
      </div>
      <div className="table-wrap mt-3">
        {load.length === 0 ? <EmptyState icon={Building2} title="No departments yet">Departments appear here.</EmptyState> : (
          <table className="responsive">
            <thead><tr><th>Department workload</th><th className="num">Open tasks</th><th className="num">Overdue</th></tr></thead>
            <tbody>{load.map((d) => <tr key={d.id}><td className="primary">{d.name}</td><td data-label="Open tasks" className="num">{d.open}</td><td data-label="Overdue" className="num">{d.late > 0 ? <b>{d.late}</b> : 0}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </section>
  );
}

/** Lower area: news and calendar, below everything that needs an answer (B5). */
async function LowerArea({ userId, today, todayDate }: { userId: string; today: string; todayDate: Date }) {
  const [pulseRows, holidays, recent] = await Promise.all([
    // The latest approved updates, the same feed as /pulse.
    db.pulseUpdate.findMany({
      where: livePulseWhere(new Date()), orderBy: [{ eventAt: "desc" }, { createdAt: "desc" }], take: 4,
      select: {
        id: true, title: true, summary: true, category: true, eventAt: true, eventTime: true, linkUrl: true, linkLabel: true, progressPct: true,
        department: { select: { name: true } }, project: { select: { name: true } }, client: { select: { name: true } }, author: { select: { displayName: true } },
      },
    }),
    db.holiday.findMany({ where: relevantHolidayWhere(todayDate), orderBy: { date: "asc" }, select: { id: true, date: true, name: true, type: true, recurring: true } }),
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);
  const nextHolidays = upcomingOccurrences(holidays, today, 3);
  const pulseItems = pulseRows.map((r) => ({
    id: r.id, title: r.title, summary: r.summary, category: r.category, eventDay: r.eventAt.toISOString().slice(0, 10), eventTime: r.eventTime,
    linkUrl: r.linkUrl, linkLabel: r.linkLabel, progressPct: r.progressPct,
    department: r.department?.name ?? null, project: r.project?.name ?? null, client: r.client?.name ?? null, author: r.author.displayName,
  }));
  return (
    <div className="dash-cols section">
      <section aria-labelledby="pulse-h">
        <div className="section-head"><h2 id="pulse-h">Company Pulse</h2><Link href="/pulse">See all updates</Link></div>
        <PulseFeed groups={groupFeed(pulseItems, today)} today={today} />
      </section>
      <div className="stack">
        <section aria-labelledby="hol">
          <div className="section-head"><h2 id="hol">Upcoming holidays</h2><Link href="/holidays">Calendar</Link></div>
          <div className="table-wrap">
            {nextHolidays.length === 0 ? <EmptyState icon={CalendarClock} title="No upcoming holidays">None are scheduled.</EmptyState> : (
              <ul className="list">
                {nextHolidays.map((h) => {
                  return <li key={h.id + h.date}><div className="grow"><b>{h.name}</b><span className="sub-line muted">{fmtDate(new Date(`${h.date}T00:00:00Z`))} · {untilLabel(h.date, today)}</span></div></li>;
                })}
              </ul>
            )}
          </div>
        </section>
        <section aria-labelledby="act">
          <div className="section-head"><h2 id="act">Recent activity</h2><Link href="/notifications">All notifications</Link></div>
          <div className="table-wrap">
            {recent.length === 0 ? <EmptyState icon={Bell} title="Nothing yet">Updates about your work appear here.</EmptyState> : (
              <ul className="list">
                {recent.map((n) => {
                  const href = notificationPath(n);
                  return <li key={n.id} className={n.readAt ? "" : "unread"}><div className="grow">{href ? <Link href={href}>{n.title}</Link> : <b>{n.title}</b>}<span className="sub-line muted">{fmtDateTime(n.createdAt)}</span></div></li>;
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
