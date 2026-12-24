import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/lib/ui";
import { APP_TIME_ZONE, todayStr } from "@/lib/tasks";
import { monthGrid, parseMonth, shiftMonth, type CalItem } from "@/lib/calendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Calendar" };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const KIND_LABEL: Record<CalItem["kind"], string> = { holiday: "Holiday", leave: "Your leave", "team-leave": "Team leave", meeting: "Meeting", task: "Task due" };

/**
 * Month view of YOUR work: tasks you own that are due, meetings you are in, your leave and company holidays.
 * Department heads also see their members' approved leave. Nothing else is shown.
 */
export default async function CalendarPage(props: { searchParams: Promise<{ m?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const today = todayStr();
  const month = parseMonth(searchParams.m, today);
  const from = new Date(`${month}-01T00:00:00Z`);from.setUTCDate(from.getUTCDate() - 7);
  const to = new Date(`${shiftMonth(month, 1)}-01T00:00:00Z`);to.setUTCDate(to.getUTCDate() + 7);
  const heads = user.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
  const [tasks, meetings, myLeave, holidays, teamLeave] = await Promise.all([
    db.task.findMany({ where: { assigneeId: user.id, dueAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, select: { id: true, title: true, dueAt: true, status: true }, take: 500 }),
    db.meeting.findMany({
      where: { startsAt: { gte: from, lt: to }, status: { not: "CANCELLED" }, OR: [{ organizerId: user.id }, { participants: { some: { userId: user.id } } }] },
      select: { id: true, title: true, startsAt: true }, take: 500,
    }),
    db.leaveRequest.findMany({ where: { requesterId: user.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lt: to }, endDate: { gte: from } }, select: { id: true, leaveType: true, startDate: true, endDate: true, status: true } }),
    db.holiday.findMany({ select: { name: true, date: true, recurring: true } }),
    heads.length ? db.leaveRequest.findMany({
      where: { status: "APPROVED", requesterId: { not: user.id }, startDate: { lt: to }, endDate: { gte: from }, requester: { memberships: { some: { departmentId: { in: heads } } } } },
      select: { startDate: true, endDate: true, requester: { select: { displayName: true } } }, take: 500,
    }) : Promise.resolve([]),
  ]);
  const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE });
  const years = [...new Set([from.getUTCFullYear(), to.getUTCFullYear()])];
  const items: CalItem[] = [
    ...tasks.map((t) => ({ date: iso(t.dueAt!), kind: "task" as const, label: t.title, href: `/tasks/${t.id}`, done: t.status === "DONE" })),
    ...meetings.map((m) => ({ date: dayFmt.format(m.startsAt), kind: "meeting" as const, label: m.title, href: `/meetings/${m.id}`, time: timeFmt.format(m.startsAt) })),
    ...myLeave.map((l) => ({ date: iso(l.startDate), endDate: iso(l.endDate), kind: "leave" as const, label: `${l.leaveType}${l.status === "PENDING" ? " (pending)" : ""}`, href: `/leave/${l.id}` })),
    ...holidays.flatMap((h) => (h.recurring ? years.map((y) => `${y}${iso(h.date).slice(4)}`) : [iso(h.date)]).map((date) => ({ date, kind: "holiday" as const, label: h.name }))),
    ...teamLeave.map((l) => ({ date: iso(l.startDate), endDate: iso(l.endDate), kind: "team-leave" as const, label: `${l.requester.displayName} away` })),
  ];
  const weeks = monthGrid(month, items);
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Shell>
      <PageHeader title="Calendar" description="Your tasks, meetings and leave, and company holidays." />
      <div className="btn-row mb-4 items-center">
        <Link className="btn quiet sm" href={`/calendar?m=${shiftMonth(month, -1)}`} aria-label="Previous month"><ChevronLeft className="ic" aria-hidden="true" /></Link>
        <h2 className="m-0">{title}</h2>
        <Link className="btn quiet sm" href={`/calendar?m=${shiftMonth(month, 1)}`} aria-label="Next month"><ChevronRight className="ic" aria-hidden="true" /></Link>
        {month !== today.slice(0, 7) && <Link className="btn ghost sm" href="/calendar">Today</Link>}
      </div>
      <div className="cal" role="table" aria-label={title}>
        <div className="cal-row cal-head" role="row">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} role="columnheader">{d}</div>)}</div>
        {weeks.map((w) => (
          <div className="cal-row" role="row" key={w[0].date}>
            {w.map((d) => (
              <div key={d.date} role="cell" className={`cal-day${d.inMonth ? "" : " out"}${d.date === today ? " today" : ""}`}>
                <span className="cal-num">{Number(d.date.slice(8))}</span>
                <ul>
                  {d.items.slice(0, 5).map((it, i) => (
                    <li key={i} className={`cal-item ${it.kind}${it.done ? " done" : ""}`} title={`${KIND_LABEL[it.kind]}: ${it.label}`}>
                      <span className="sr-only">{KIND_LABEL[it.kind]}: </span>
                      {it.time && <span className="num">{it.time} </span>}
                      {it.href ? <Link href={it.href}>{it.label}</Link> : it.label}
                    </li>
                  ))}
                  {d.items.length > 5 && <li className="muted">+{d.items.length - 5} more</li>}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="muted cal-legend">
        {(Object.keys(KIND_LABEL) as CalItem["kind"][]).filter((k) => k !== "team-leave" || heads.length).map((k) => <span key={k} className={`cal-item ${k}`}>{KIND_LABEL[k]}</span>)}
      </p>
    </Shell>
  );
}
