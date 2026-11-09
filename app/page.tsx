import Link from "next/link";
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, Clock, FolderKanban, HandHelping, ListTodo, Receipt, TrendingUp, Users } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, todayStr, visibleTaskWhere, OPEN_STATUSES, parseDueDate } from "@/lib/tasks";
import { EmptyState, PageHeader } from "@/lib/ui";
import { TaskTable } from "@/lib/task-ui";
import { OPEN_LEAD_STAGES, approvalQueues, leaveReviewWhere, outstandingLabel, severeNote, visibleWidgets } from "@/lib/dashboard";
import { visibleProjectWhere, OPEN_PROJECT_STATUSES } from "@/lib/projects";
import { visibleLeadWhere } from "@/lib/leads";
import { expenseWhere } from "@/lib/expenses";
import { purchaseWhere } from "@/lib/purchases";
import { untilLabel } from "@/lib/holidays";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";
import { notificationPath } from "@/lib/notification-link";
import { isUnresolved } from "@/lib/incidents";
import { fmtDateTime } from "@/lib/tasks";

export const dynamic = "force-dynamic";

function Tile({ href, icon: Icon, label, value, note, tone }: { href: string; icon: typeof ListTodo; label: string; value: string | number; note?: string; tone?: "warn" | "bad" }) {
  return (
    <Link href={href} className={`stat${tone ? ` ${tone}` : ""}`}>
      <span className="stat-top">{label}<Icon className="ic" aria-hidden="true" /></span>
      <span className="stat-num">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </Link>
  );
}

export default async function Home() {
  const user = await requireUser();
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const weekEnd = new Date(todayDate.getTime() + 7 * 86_400_000);
  const mine = { AND: [visibleTaskWhere(user), { assigneeId: user.id }] };
  const open = { ...mine, AND: [...mine.AND, { status: { in: [...OPEN_STATUSES] } }] };
  const widgets = visibleWidgets(user);
  const queues = approvalQueues(user);

  const [openN, overdueN, weekN, blockedN, handoverN, unreadN, nextUp] = await Promise.all([
    db.task.count({ where: open }),
    db.task.count({ where: { AND: [...open.AND, { dueAt: { lt: todayDate } }] } }),
    db.task.count({ where: { AND: [...open.AND, { dueAt: { gte: todayDate, lte: weekEnd } }] } }),
    db.task.count({ where: { AND: [...mine.AND, { status: "BLOCKED" }] } }),
    db.handover.count({ where: { receiverId: user.id, status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } } }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    db.task.findMany({
      where: open, take: 5, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      select: { id: true, title: true, status: true, priority: true, dueAt: true, assignee: { select: { displayName: true } } },
    }),
  ]);

  const queueCounts = await Promise.all(queues.map(async (q) => {
    switch (q.key) {
      case "leave": return db.leaveRequest.count({ where: leaveReviewWhere(user) });
      case "expense-approve": return db.expense.count({ where: expenseWhere(user, "review") });
      case "expense-pay": return db.expense.count({ where: expenseWhere(user, "pay") });
      case "purchase-approve": return db.purchaseRequest.count({ where: purchaseWhere(user, "review") });
      default: return db.purchaseRequest.count({ where: purchaseWhere(user, "order") });
    }
  }));

  const has = (w: string) => (widgets as string[]).includes(w);
  const [people, projects, leads, invoiceGroups, incidents, holidays, recent] = await Promise.all([
    db.user.count({ where: { status: "ACTIVE" } }),
    db.project.count({ where: { AND: [visibleProjectWhere(user), { status: { in: [...OPEN_PROJECT_STATUSES] } }] } }),
    has("leads") ? db.lead.count({ where: { AND: [visibleLeadWhere(user), { stage: { in: [...OPEN_LEAD_STAGES] } }] } }) : Promise.resolve(0),
    has("invoices") ? db.financeRecord.groupBy({ by: ["currency"], where: { kind: "INVOICE", status: "OPEN" }, _sum: { amountMinor: true }, _count: { _all: true } }) : Promise.resolve([]),
    has("incidents") ? db.incident.findMany({ where: { status: { notIn: ["RESOLVED", "CLOSED"] } }, select: { status: true, severity: true }, take: 500 }) : Promise.resolve([]),
    db.holiday.findMany({ where: relevantHolidayWhere(todayDate), orderBy: { date: "asc" }, select: { id: true, date: true, name: true, type: true, recurring: true } }),
    db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);

  const unresolved = incidents.filter((i) => isUnresolved(i.status));
  const severe = unresolved.filter((i) => i.severity === "HIGH" || i.severity === "CRITICAL").length;
  const nextHolidays = upcomingOccurrences(holidays, today, 3);
  const decisionsTotal = queueCounts.reduce((a, b) => a + b, 0);

  return (
    <Shell>
      <PageHeader title="My work" description={`Hello ${user.displayName.split(" ")[0]}. Here is what needs you today.`} />

      <div className="stats dash-stats">
        <Tile href="/tasks" icon={ListTodo} label="Open tasks" value={openN} note="Assigned to you" />
        <Tile href="/tasks?due=overdue" icon={AlertTriangle} label="Overdue" value={overdueN} tone={overdueN > 0 ? "bad" : undefined} />
        <Tile href="/tasks?due=week" icon={CalendarClock} label="Due in 7 days" value={weekN} />
        <Tile href="/tasks?status=BLOCKED" icon={Clock} label="Blocked" value={blockedN} tone={blockedN > 0 ? "warn" : undefined} />
        <Tile href="/handovers" icon={HandHelping} label="Handovers to answer" value={handoverN} tone={handoverN > 0 ? "warn" : undefined} />
        <Tile href="/notifications" icon={Bell} label="Unread notifications" value={unreadN} />
      </div>

      <section className="section" aria-labelledby="next-up">
        <div className="section-head"><h2 id="next-up">Next up</h2><Link href="/tasks">All tasks</Link></div>
        <TaskTable rows={nextUp} empty="You have no open tasks. Nice." />
      </section>

      {queues.length > 0 && (
        <section className="section" aria-labelledby="decide">
          <div className="section-head"><h2 id="decide">Waiting on your decision</h2></div>
          <div className="stats dash-stats">
            {queues.map((q, i) => <Tile key={q.key} href={q.href} icon={CheckCircle2} label={q.label} value={queueCounts[i]} tone={queueCounts[i] > 0 ? "warn" : undefined} />)}
          </div>
          {decisionsTotal === 0 && <p className="muted">Nothing is waiting for you.</p>}
        </section>
      )}

      <section className="section" aria-labelledby="company">
        <div className="section-head"><h2 id="company">Company</h2></div>
        <div className="stats dash-stats">
          <Tile href="/directory" icon={Users} label="People" value={people} note="Active employees" />
          <Tile href="/projects" icon={FolderKanban} label="Active projects" value={projects} />
          {has("leads") && <Tile href="/leads" icon={TrendingUp} label="Open leads" value={leads} />}
          {has("invoices") && <Tile href="/invoices" icon={Receipt} label="Outstanding invoices" value={outstandingLabel(invoiceGroups.map((g) => ({ currency: g.currency, minor: g._sum.amountMinor ?? 0, count: g._count._all })))} />}
          {has("incidents") && <Tile href="/incidents" icon={AlertTriangle} label="Active incidents" value={unresolved.length} note={severeNote(severe)} tone={severe > 0 ? "bad" : undefined} />}
        </div>
      </section>

      <div className="dash-cols section">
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
    </Shell>
  );
}
