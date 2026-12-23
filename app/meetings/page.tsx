import Link from "next/link";
import { Video } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { APP_TIME_ZONE } from "@/lib/tasks";
import { bucketOf, formatMeetingRange, visibleMeetingWhere, type Bucket } from "@/lib/meetings";
import { MeetingStatusBadge } from "@/lib/meeting-ui";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Meetings" };

export default async function Meetings(
  props: { searchParams: Promise<{ error?: string; ok?: string; all?: string }> }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  // Administrators can switch to every company meeting (they may manage any of them). Everyone else only ever sees their own.
  const showAll = user.systemRole === "ADMIN" && searchParams.all === "1";
  const scope = showAll ? {} : visibleMeetingWhere(user);
  const now = new Date();
  // Only meetings I organise or am invited to (visibleMeetingWhere). Open ones in full; closed ones are the latest 25.
  const [open, closed] = await Promise.all([
    db.meeting.findMany({ where: { AND: [scope, { status: "SCHEDULED" }] }, orderBy: { startsAt: "asc" }, take: 100, include: { organizer: { select: { displayName: true } }, participants: { where: { userId: user.id }, select: { response: true } } } }),
    db.meeting.findMany({ where: { AND: [scope, { status: { not: "SCHEDULED" } }] }, orderBy: { startsAt: "desc" }, take: 25, include: { organizer: { select: { displayName: true } }, participants: { where: { userId: user.id }, select: { response: true } } } }),
  ]);
  type Row = (typeof open)[number];
  const groups: { key: Bucket; title: string; empty?: string; rows: Row[] }[] = [
    { key: "needs_outcome", title: "Needs an outcome", rows: open.filter((m) => bucketOf(m, now) === "needs_outcome" && m.organizerId === user.id) },
    { key: "now", title: "Happening now", rows: open.filter((m) => bucketOf(m, now) === "now") },
    { key: "upcoming", title: "Upcoming", empty: "No meetings coming up.", rows: open.filter((m) => bucketOf(m, now) === "upcoming") },
    { key: "past", title: "Earlier", empty: "Nothing earlier yet.", rows: closed },
  ];
  const row = (m: Row) => {
    const mine = m.participants[0]?.response;
    return (
      <li key={m.id}>
        <div className="grow">
          <Link href={`/meetings/${m.id}`}>{m.title}</Link>
          <span className="sub-line muted">{formatMeetingRange(m.startsAt, m.endsAt, APP_TIME_ZONE)} · created by {m.organizerId === user.id ? "you" : m.organizer.displayName}{mine === "PENDING" && m.organizerId !== user.id ? " · your answer is needed" : ""}</span>
        </div>
        <MeetingStatusBadge status={m.status} />
      </li>
    );
  };
  return (
    <Shell>
      <PageHeader title="Meetings" description={showAll ? "Every meeting in the company. All are owned by the company Google account." : "Meetings you created or are invited to. Each one is created on the company Google Calendar with a Meet link."} actions={<>{user.systemRole === "ADMIN" && <Link className="btn ghost" href={showAll ? "/meetings" : "/meetings?all=1"}>{showAll ? "Show only mine" : "Show all company meetings"}</Link>}<Link className="btn" href="/meetings/new">Schedule meeting</Link></>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {open.length + closed.length === 0 && <div className="table-wrap"><EmptyState icon={Video} title="No meetings yet" action={<Link className="btn" href="/meetings/new">Schedule meeting</Link>}>Schedule one to invite colleagues and outside guests.</EmptyState></div>}
      {open.length + closed.length > 0 && groups.filter((g) => g.rows.length > 0 || g.empty).map((g) => (
        <section key={g.key} aria-labelledby={`h-${g.key}`}>
          <div className="section-head"><h2 id={`h-${g.key}`}>{g.title}</h2></div>
          <div className="table-wrap">{g.rows.length === 0 ? <p className="muted" style={{ padding: "1rem" }}>{g.empty}</p> : <ul className="list">{g.rows.map(row)}</ul>}</div>
        </section>
      ))}
    </Shell>
  );
}
