import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAccessLead } from "@/lib/lead-stages";
import { canAccessProject } from "@/lib/projects";
import { APP_TIME_ZONE } from "@/lib/tasks";
import { toLocalInput } from "@/lib/meetings";
import { MeetingFields, toPersonOptions } from "@/lib/meeting-ui";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { scheduleMeeting } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New meeting" };
type P = { error?: string; title?: string; agenda?: string; start?: string; durationMinutes?: string; guests?: string; colleagueIds?: string; clientToken?: string; leadId?: string; projectId?: string };

export default async function NewMeeting(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const v = searchParams;
  const leadId = (v.leadId ?? "").slice(0, 60), projectId = (v.projectId ?? "").slice(0, 60);

  // Starting from a deal or project: only if the person can already open it. The contact's address is offered as the first outside guest.
  let heading = "Schedule meeting", linked: string | null = null, guestHint = "", titleHint = "";
  if (leadId) {
    const l = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, organizationName: true, contactEmail: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } });
    if (l && canAccessLead(user, l)) { linked = `Deal: ${l.organizationName}`; guestHint = l.contactEmail ?? ""; titleHint = `Meeting with ${l.organizationName}`; }
  } else if (projectId) {
    const p = await db.project.findUnique({ where: { id: projectId }, select: { id: true, name: true, ownerId: true, createdById: true, departmentId: true, status: true, members: { select: { userId: true } } } });
    if (p && canAccessProject(user, p)) { linked = `Project: ${p.name}`; titleHint = `${p.name}: meeting`; }
  }
  const linkOk = !!linked;
  const people = toPersonOptions(await db.user.findMany({
    where: { status: "ACTIVE", id: { not: user.id } }, orderBy: { displayName: "asc" }, take: 500,
    select: { id: true, displayName: true, memberships: { select: { isPrimary: true, department: { select: { name: true } } } } },
  }));
  const minLocal = toLocalInput(new Date(), APP_TIME_ZONE);
  return (
    <Shell>
      <PageHeader title={heading} crumbs={[{ label: "Meetings", href: "/meetings" }, { label: "Schedule" }]} description="Creates a Google Calendar event with a Meet link and emails the invitations. An invitation is not an acknowledgement: invited people answer for themselves." />
      <Flash error={v.error} />
      {linked && <p className="muted">Linked to {linked}</p>}
      <form action={scheduleMeeting} className="panel form-narrow">
        <input type="hidden" name="clientToken" value={v.clientToken || randomUUID()} />
        {linkOk && leadId ? <input type="hidden" name="leadId" value={leadId} /> : null}
        {linkOk && projectId && !leadId ? <input type="hidden" name="projectId" value={projectId} /> : null}
        <MeetingFields v={{ ...v, title: v.title ?? titleHint, guests: v.guests ?? guestHint, colleagueIds: (v.colleagueIds ?? "").split(",").filter(Boolean) }} people={people} minLocal={minLocal} timeZone={APP_TIME_ZONE} />
        <div className="btn-row"><SubmitButton>Schedule and send invitations</SubmitButton><Link className="btn ghost" href="/meetings">Cancel</Link></div>
      </form>
    </Shell>
  );
}
