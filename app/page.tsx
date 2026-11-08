import Link from "next/link";
import { AlertTriangle, Bell, CalendarClock, ClipboardList, Inbox, OctagonAlert } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { OPEN_STATUSES, todayStr } from "@/lib/tasks";
import { ackCutoff } from "@/lib/handovers";
import { PageHeader } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function MyWork() {
  const user = await requireUser();
  const open = [...OPEN_STATUSES];
  const start = new Date(`${todayStr()}T00:00:00.000Z`);
  const weekEnd = new Date(start.getTime() + 7 * 86_400_000);
  const mine = { assigneeId: user.id, status: { in: open } };

  const [openCount, overdue, dueWeek, blocked, unread, awaiting, unacked] = await Promise.all([
    db.task.count({ where: mine }),
    db.task.count({ where: { ...mine, dueAt: { lt: start } } }),
    db.task.count({ where: { ...mine, dueAt: { gte: start, lt: weekEnd } } }),
    db.task.count({ where: { assigneeId: user.id, status: "BLOCKED" } }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    db.handover.count({ where: { receiverId: user.id, status: "PENDING" } }),
    db.handover.count({ where: { receiverId: user.id, status: "PENDING", sentAt: { lt: ackCutoff() } } }),
  ]);

  return (
    <Shell>
      <PageHeader title="My work" description={`Hello, ${user.displayName}. Counts below are for tasks assigned to you and handovers sent to you.`} />
      <div className="stats">
        <Link className="stat" href="/tasks?scope=assigned">
          <span className="stat-top">Open tasks<ClipboardList className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{openCount}</span><span className="stat-note">To do, in progress or blocked</span>
        </Link>
        <Link className={`stat${overdue > 0 ? " warn" : ""}`} href="/tasks?scope=assigned&overdue=1">
          <span className="stat-top">Overdue<AlertTriangle className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{overdue}</span><span className="stat-note">Past their due date</span>
        </Link>
        <Link className="stat" href="/tasks?scope=assigned&due=week">
          <span className="stat-top">Due in 7 days<CalendarClock className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{dueWeek}</span><span className="stat-note">Open tasks due this week</span>
        </Link>
        <Link className={`stat${blocked > 0 ? " warn" : ""}`} href="/tasks?scope=assigned&status=BLOCKED">
          <span className="stat-top">Blocked<OctagonAlert className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{blocked}</span><span className="stat-note">Waiting on something</span>
        </Link>
        <Link className={`stat${unacked > 0 ? " warn" : ""}`} href="/handovers">
          <span className="stat-top">Handovers to answer<Inbox className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{awaiting}</span>
          <span className="stat-note">{unacked > 0 ? `${unacked} not acknowledged in time` : "Awaiting your response"}</span>
        </Link>
        <Link className="stat" href="/notifications">
          <span className="stat-top">Unread notifications<Bell className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{unread}</span><span className="stat-note">Since you last looked</span>
        </Link>
      </div>
    </Shell>
  );
}
