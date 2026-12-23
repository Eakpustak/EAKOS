import { Suspense } from "react";
import { can } from "@/lib/permissions";
import Link from "next/link";
import { CalendarCheck, CalendarDays, ClipboardCheck, Hourglass, UserX } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { LeaveTable } from "@/lib/leave-ui";
import { PageHeader } from "@/lib/ui";
import { TileSkeletons } from "@/lib/section-skeleton";
import { fmtDate, todayStr } from "@/lib/tasks";

import { checklistSummary } from "@/lib/checklists";
import { untilLabel } from "@/lib/holidays";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "HR overview" };

const SOON_DAYS = 14;

export default async function HrDashboard() {
  const user = await requireUser();
  if (!can(user, "hr.leave.read_all")) redirect("/");
  const today = todayStr();
  const t = new Date(`${today}T00:00:00.000Z`);
  const soon = new Date(t.getTime() + SOON_DAYS * 86_400_000);
  const sel = { id: true, leaveType: true, startDate: true, endDate: true, status: true, requester: { select: { displayName: true } } } as const;

  const [pending, outToday, starting] = await Promise.all([
    db.leaveRequest.count({ where: { status: "PENDING" } }),
    db.leaveRequest.findMany({ where: { status: "APPROVED", startDate: { lte: t }, endDate: { gte: t } }, orderBy: { endDate: "asc" }, take: 50, select: sel }),
    db.leaveRequest.findMany({ where: { status: "APPROVED", startDate: { gt: t, lte: soon } }, orderBy: { startDate: "asc" }, take: 50, select: sel }),
  ]);

  return (
    <Shell>
      <PageHeader title="HR overview" description="Read-only view of leave across the company. Decisions stay with each department head." />
      <div className="stats mb-6">
        <Link className="stat" href="/leave?view=all">
          <span className="stat-top">Awaiting a decision<Hourglass className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{pending}</span><span className="stat-note">Pending leave requests</span>
        </Link>
        <div className="stat">
          <span className="stat-top">Out today<UserX className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{outToday.length}</span><span className="stat-note">Approved leave in progress</span>
        </div>
        <div className="stat">
          <span className="stat-top">Starting soon<CalendarCheck className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{starting.length}</span><span className="stat-note">Next {SOON_DAYS} days</span>
        </div>
        <Suspense fallback={<TileSkeletons count={2} />}><PeopleTiles userId={user.id} today={today} /></Suspense>
      </div>
      <h2 style={{ margin: "1.5rem 0 .75rem" }}>Out today</h2>
      <LeaveTable rows={outToday} showPerson empty="Nobody is on approved leave today." />
      <h2 style={{ margin: "1.5rem 0 .75rem" }}>Starting in the next {SOON_DAYS} days</h2>
      <LeaveTable rows={starting} showPerson empty="No approved leave starts in this window." />
    </Shell>
  );
}

/** Checklists and the next holiday stream in (P3): they read many rows for two tiles, so who is out never waits for them. */
async function PeopleTiles({ userId, today }: { userId: string; today: string }) {
  const [holidays, openCases] = await Promise.all([
    db.holiday.findMany({ where: relevantHolidayWhere(new Date(`${today}T00:00:00.000Z`)), orderBy: { date: "asc" }, take: 500 }),
    db.peopleCase.findMany({ where: { status: "OPEN", subjectId: { not: userId } }, take: 200, select: { type: true, items: { select: { status: true, dueAt: true } } } }),
  ]);
  const cl = checklistSummary(openCases, today);
  const next = upcomingOccurrences(holidays, today, 1)[0];
  return (
    <>
        <Link className="stat" href="/checklists">
          <span className="stat-top">Checklists<ClipboardCheck className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{cl.openCases}</span>
          <span className="stat-note">{cl.openSteps} open steps · {cl.overdueSteps} overdue</span>
        </Link>
        <Link className="stat" href="/holidays">
          <span className="stat-top">Next holiday<CalendarDays className="ic" aria-hidden="true" /></span>
          <span className="stat-num" style={{ fontSize: "1.1rem" }}>{next ? fmtDate(new Date(`${next.date}T00:00:00.000Z`)) : "None set"}</span>
          <span className="stat-note">{next ? `${next.name} · ${untilLabel(next.date, today)}` : "Add the calendar"}</span>
        </Link>
    </>
  );
}
