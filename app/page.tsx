import Link from "next/link";
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, Inbox, ListTodo, ShieldAlert } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader, EmptyState, PriorityBadge } from "@/lib/ui";
import { OPEN_STATUSES, fmtDate, fmtDateTime, isOverdue, todayStr, visibleTaskWhere } from "@/lib/tasks";
import { OPEN_LEAD_STAGES, approvalQueues, leaveReviewWhere, outstandingLabel, severeNote, visibleWidgets } from "@/lib/dashboard";
import { visibleLeadWhere } from "@/lib/leads";
import { visibleProjectWhere } from "@/lib/projects";
import { expenseWhere } from "@/lib/expenses";
import { purchaseWhere } from "@/lib/purchases";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";
import { notificationPath } from "@/lib/notification-link";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireUser();
  const widgets = visibleWidgets(user);
  const has = (w: (typeof widgets)[number]) => widgets.includes(w);
  const queues = approvalQueues(user);

  const today = todayStr();
  const start = new Date(`${today}T00:00:00.000Z`);
  const weekEnd = new Date(start.getTime() + 7 * 86_400_000);
  const open = [...OPEN_STATUSES];
  // Same filters as /tasks (scope "assigned"), so a tile and the list behind it agree.
  const mine = { AND: [visibleTaskWhere(user), { assigneeId: user.id }] };

  const [openN, overdueN, dueWeekN, blockedN, awaitingHandovers, unread, nextUp, recent, holidayRows, people, projectN] = await Promise.all([
    db.task.count({ where: { AND: [mine, { status: { in: open } }] } }),
    db.task.count({ where: { AND: [mine, { status: { in: open }, dueAt: { lt: start } }] } }),
    db.task.count({ where: { AND: [mine, { status: { in: open }, dueAt: { gte: start, lt: weekEnd } }] } }),
    db.task.count({ where: { AND: [mine, { status: "BLOCKED" }] } }),
    db.handover.count({ where: { receiverId: user.id, status: "PENDING" } }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    db.task.findMany({
      where: { AND: [mine, { status: { in: open } }] },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 5,
      select: { id: true, title: true, status: true, priority: true, dueAt: true },
    }),
    db.notification.findMany({
      where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 5,
      select: { id: true, title: true, createdAt: true, readAt: true, taskId: true, handoverId: true, contentId: true, leadId: true, projectId: true, leaveId: true, caseId: true, expenseId: true, purchaseId: true, serviceId: true },
    }),
    db.holiday.findMany({ where: relevantHolidayWhere(start), select: { id: true, date: true, name: true, type: true, recurring: true } }),
    db.user.count({ where: { status: "ACTIVE" } }),
    db.project.count({ where: { AND: [visibleProjectWhere(user), { status: "ACTIVE" }] } }),
  ]);

  // Company widgets. A widget the person may not see is neither rendered nor queried: each query below is behind has(...).
  const leadN = has("leads") ? await db.lead.count({ where: { AND: [visibleLeadWhere(user), { stage: { in: OPEN_LEAD_STAGES } }] } }) : 0;
  const owed = has("invoices") ? await db.financeRecord.groupBy({ by: ["currency"], where: { kind: "INVOICE", status: "OPEN" }, _sum: { amountMinor: true }, _count: { _all: true } }) : [];
  const incidentN = has("incidents") ? await db.incident.count({ where: { status: { not: "RESOLVED" } } }) : 0;
  const severeN = has("incidents") ? await db.incident.count({ where: { status: { not: "RESOLVED" }, severity: { in: ["HIGH", "CRITICAL"] } } }) : 0;

  const counts = await Promise.all(queues.map(async (q) => {
    switch (q.key) {
      case "leave": return db.leaveRequest.count({ where: leaveReviewWhere(user) });
      case "expense-approve": return db.expense.count({ where: expenseWhere(user, "review") });
      case "expense-pay": return db.expense.count({ where: expenseWhere(user, "pay") });
      case "purchase-approve": return db.purchaseRequest.count({ where: purchaseWhere(user, "review") });
      case "purchase-order": return db.purchaseRequest.count({ where: purchaseWhere(user, "order") });
    }
  }));

  const holidays = upcomingOccurrences(holidayRows, today, 3);

  return (
    <Shell>
      <PageHeader title="My work" description={`Hello, ${user.displayName}. Here is what needs you today.`} />

      <section className="stats" aria-label="My work" style={{ marginBottom: "1.5rem" }}>
        <Link className="stat" href="/tasks?scope=assigned&status=open">
          <span className="stat-top">Open tasks<ListTodo className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{openN}</span>
        </Link>
        <Link className={`stat${overdueN > 0 ? " bad" : ""}`} href="/tasks?scope=assigned&overdue=1">
          <span className="stat-top">Overdue<AlertTriangle className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{overdueN}</span>
        </Link>
        <Link className="stat" href="/tasks?scope=assigned&due=week">
          <span className="stat-top">Due in 7 days<CalendarClock className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{dueWeekN}</span>
        </Link>
        <Link className={`stat${blockedN > 0 ? " warn" : ""}`} href="/tasks?scope=assigned&status=BLOCKED">
          <span className="stat-top">Blocked<ShieldAlert className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{blockedN}</span>
        </Link>
        <Link className={`stat${awaitingHandovers > 0 ? " warn" : ""}`} href="/handovers?scope=incoming&status=PENDING">
          <span className="stat-top">Handovers to answer<Inbox className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{awaitingHandovers}</span>
        </Link>
        <Link className="stat" href="/notifications">
          <span className="stat-top">Unread notifications<Bell className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{unread}</span>
        </Link>
      </section>

      {queues.length > 0 && (
        <section className="card" style={{ marginBottom: "1.5rem" }} aria-label="Waiting on your decision">
          <div className="card-head"><h2>Waiting on your decision</h2></div>
          <ul className="list">
            {queues.map((q, i) => (
              <li key={q.key}>
                <Link href={q.href}>{q.label}</Link>
                <span className="num" style={{ marginLeft: "auto" }}>{counts[i] ?? 0}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 style={{ fontSize: "1rem", margin: "0 0 .75rem" }}>Company</h2>
      <section className="stats" aria-label="Company" style={{ marginBottom: "1.5rem" }}>
        <Link className="stat" href="/directory"><span className="stat-top">People</span><span className="stat-num">{people}</span></Link>
        <Link className="stat" href="/projects"><span className="stat-top">Active projects</span><span className="stat-num">{projectN}</span></Link>
        {has("leads") && <Link className="stat" href="/leads"><span className="stat-top">Open leads</span><span className="stat-num">{leadN}</span></Link>}
        {has("invoices") && (
          <Link className="stat" href="/invoices"><span className="stat-top">Outstanding invoices</span><span className="stat-num" style={{ fontSize: "1.25rem" }}>{outstandingLabel(owed.map((o) => ({ currency: o.currency, minor: o._sum.amountMinor ?? 0, count: o._count._all })))}</span></Link>
        )}
        {has("incidents") && (
          <Link className={`stat${severeN > 0 ? " bad" : ""}`} href="/incidents"><span className="stat-top">Active incidents</span><span className="stat-num">{incidentN}</span>{severeN > 0 && <span className="stat-note">{severeNote(severeN)}</span>}</Link>
        )}
      </section>

      <div className="dash-cols">
        <section className="card" aria-label="Next up">
          <div className="card-head"><h2>Next up</h2></div>
          {nextUp.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nothing open">You have no open tasks assigned to you.</EmptyState>
          ) : (
            <ul className="list">
              {nextUp.map((t) => (
                <li key={t.id}>
                  <Link href={`/tasks/${t.id}`}>{t.title}</Link>
                  <span style={{ marginLeft: "auto" }} className="btn-row">
                    <PriorityBadge priority={t.priority} />
                    <span className={`num${isOverdue(t) ? " overdue" : ""}`}>{fmtDate(t.dueAt)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="card-foot"><Link href="/tasks">All tasks</Link></div>
        </section>

        <div style={{ display: "grid", gap: "1.5rem", alignContent: "start" }}>
          <section className="card" aria-label="Upcoming holidays">
            <div className="card-head"><h2>Upcoming holidays</h2></div>
            {holidays.length === 0 ? (
              <div className="card-body muted">No upcoming holidays on the calendar.</div>
            ) : (
              <ul className="list">
                {holidays.map((h) => <li key={`${h.id}-${h.date}`}><span>{h.name}</span><span className="num" style={{ marginLeft: "auto" }}>{fmtDate(new Date(`${h.date}T00:00:00.000Z`))}</span></li>)}
              </ul>
            )}
            <div className="card-foot"><Link href="/holidays">Holiday calendar</Link></div>
          </section>

          <section className="card" aria-label="Recent activity">
            <div className="card-head"><h2>Recent activity</h2></div>
            {recent.length === 0 ? (
              <div className="card-body muted">Nothing yet.</div>
            ) : (
              <ul className="list">
                {recent.map((n) => {
                  const href = notificationPath(n);
                  return (
                    <li key={n.id} className={n.readAt ? undefined : "unread"}>
                      {href ? <Link href={href}>{n.title}</Link> : <span>{n.title}</span>}
                      <span className="muted" style={{ marginLeft: "auto" }}>{fmtDateTime(n.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="card-foot"><Link href="/notifications">All notifications</Link></div>
          </section>
        </div>
      </div>
    </Shell>
  );
}
