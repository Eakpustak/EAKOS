import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { APP_TIME_ZONE } from "@/lib/tasks";
import { canAccessMeeting, canEditMeeting, canManageMeeting, toLocalInput } from "@/lib/meetings";
import { MeetingFields, toPersonOptions } from "@/lib/meeting-ui";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { editMeeting } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Change meeting" };
type P = { error?: string; title?: string; agenda?: string; start?: string; durationMinutes?: string; guests?: string; colleagueIds?: string };

export default async function EditMeeting(props: { params: Promise<{ id: string }>; searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const m = await db.meeting.findUnique({
    where: { id: params.id.slice(0, 60) },
    include: { participants: { select: { userId: true, email: true } } },
  });
  if (!m || !canAccessMeeting(user, m)) notFound();
  const back = `/meetings/${m.id}`;
  if (!canManageMeeting(user, m) || !canEditMeeting(m, new Date())) redirect(back);
  const v = searchParams;
  const people = toPersonOptions(await db.user.findMany({
    where: { status: "ACTIVE", id: { not: user.id } }, orderBy: { displayName: "asc" }, take: 500,
    select: { id: true, displayName: true, memberships: { select: { isPrimary: true, department: { select: { name: true } } } } },
  }));
  const values = {
    title: v.title ?? m.title, agenda: v.agenda ?? m.agenda ?? "", start: v.start ?? toLocalInput(m.startsAt, APP_TIME_ZONE),
    durationMinutes: v.durationMinutes ?? String(Math.round((m.endsAt.getTime() - m.startsAt.getTime()) / 60000)),
    guests: v.guests ?? m.participants.filter((p) => !p.userId).map((p) => p.email).join(", "),
    colleagueIds: v.colleagueIds !== undefined ? v.colleagueIds.split(",").filter(Boolean) : m.participants.flatMap((p) => (p.userId && p.userId !== m.organizerId ? [p.userId] : [])),
  };
  return (
    <Shell>
      <PageHeader title="Change meeting" crumbs={[{ label: "Meetings", href: "/meetings" }, { label: m.title, href: back }, { label: "Change" }]} description="Moving the meeting asks everyone to confirm the new time. Google emails the update." />
      <Flash error={v.error} />
      <form action={editMeeting} className="panel form-narrow">
        <input type="hidden" name="id" value={m.id} />
        <input type="hidden" name="version" value={m.version} />
        <MeetingFields v={values} people={people} minLocal={toLocalInput(new Date(), APP_TIME_ZONE)} timeZone={APP_TIME_ZONE} />
        <div className="btn-row"><SubmitButton>Save changes</SubmitButton><Link className="btn ghost" href={back}>Cancel</Link></div>
      </form>
    </Shell>
  );
}
