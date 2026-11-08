import Link from "next/link";
import { AlertTriangle, Bell, CalendarClock, Inbox, ListChecks, OctagonAlert, Plus, type LucideIcon } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { TaskTable } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { OPEN_STATUSES, todayStr, visibleTaskWhere } from "@/lib/tasks";

export const dynamic = "force-dynamic";

type Tile = { href: string; label: string; value: number; note: string; icon: LucideIcon; warn?: boolean };

/** "My work": what needs this person's attention now. Every number uses the same access rule as the list it links to. */
export default async function Home() {
  const user = await requireUser();
  const today = new Date(`${todayStr()}T00:00:00.000Z`);
  const weekEnd = new Date(today.getTime() + 7 * 86_400_000);
  const mine = { AND: [visibleTaskWhere(user), { assigneeId: user.id }] };
  const open = { status: { in: [...OPEN_STATUSES] } };

  const [openCount, overdue, dueWeek, blocked, awaitingHandover, unread, next] = await Promise.all([
    db.task.count({ where: { AND: [mine, open] } }),
    db.task.count({ where: { AND: [mine, open, { dueAt: { lt: today } }] } }),
    db.task.count({ where: { AND: [mine, open, { dueAt: { gte: today, lt: weekEnd } }] } }),
    db.task.count({ where: { AND: [mine, { status: "BLOCKED" }] } }),
    db.handover.count({ where: { receiverId: user.id, status: "PENDING" } }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    db.task.findMany({
      where: { AND: [mine, open] },
      include: { assignee: { select: { displayName: true } } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 5,
    }),
  ]);

  const tiles: Tile[] = [
    { href: "/tasks?scope=assigned", label: "Open tasks", value: openCount, note: "assigned to you", icon: ListChecks },
    { href: "/tasks?scope=assigned&overdue=1", label: "Overdue", value: overdue, note: "past their due date", icon: AlertTriangle, warn: overdue > 0 },
    { href: "/tasks?scope=assigned&due=week", label: "Due in 7 days", value: dueWeek, note: "coming up", icon: CalendarClock },
    { href: "/tasks?scope=assigned&status=BLOCKED", label: "Blocked", value: blocked, note: "waiting on something", icon: OctagonAlert, warn: blocked > 0 },
    { href: "/handovers?scope=incoming", label: "Handovers to answer", value: awaitingHandover, note: "waiting for your response", icon: Inbox, warn: awaitingHandover > 0 },
    { href: "/notifications", label: "Unread notifications", value: unread, note: "not yet opened", icon: Bell },
  ];

  return (
    <Shell>
      <PageHeader
        title="My work"
        description={`Welcome back, ${user.displayName}. Here is what needs you.`}
        actions={<Link className="btn" href="/tasks/new"><Plus className="ic" aria-hidden="true" />New task</Link>}
      />
      <section aria-label="Summary">
        <div className="stats dash-stats">
          {tiles.map((t) => (
            <Link key={t.label} className="stat" href={t.href}>
              <span className="stat-top">{t.label}<t.icon className="ic" aria-hidden="true" /></span>
              <span className="stat-num" style={t.warn ? { color: "var(--danger)" } : undefined}>{t.value}</span>
              <span className="stat-note">{t.note}</span>
            </Link>
          ))}
        </div>
      </section>
      <section aria-labelledby="next-up" style={{ marginTop: "2rem" }}>
        <h2 id="next-up" style={{ fontSize: "1.05rem", marginBottom: ".75rem" }}>Next up</h2>
        <TaskTable rows={next} empty="You have no open tasks. Create one, or check Handovers for work sent to you." />
        {openCount > next.length && <p className="muted" style={{ marginTop: ".75rem" }}><Link href="/tasks?scope=assigned">See all {openCount} open tasks</Link></p>}
      </section>
    </Shell>
  );
}
