import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { APP_TIME_ZONE, fmtDateTime } from "@/lib/tasks";
import {
  canAccessMeeting, canCancelMeeting, canCompleteMeeting, canEditMeeting, canManageMeeting, canMarkMissed, canRespond, formatMeetingRange, syncGaveUp, syncLabel,
  MAX_OUTCOME, MAX_REASON, MEETING_OWNER_NAME,
} from "@/lib/meetings";
import { canAccessLead as canAccessDealLink } from "@/lib/lead-stages";
import { MeetingStatusBadge } from "@/lib/meeting-ui";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { cancelMeeting, completeMeeting, markMeetingMissed, respondToMeeting, retryCalendar } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Meeting" };
const RESP: Record<string, string> = { PENDING: "Not answered", ACCEPTED: "Will attend", DECLINED: "Cannot attend" };

export default async function MeetingPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const m = await db.meeting.findUnique({
    where: { id: params.id.slice(0, 60) },
    include: {
      organizer: { select: { displayName: true } },
      participants: { orderBy: [{ userId: "asc" }, { name: "asc" }], select: { userId: true, email: true, name: true, response: true } },
      events: { orderBy: { createdAt: "desc" }, take: 30, select: { id: true, type: true, note: true, createdAt: true, actorId: true } },
      lead: { select: { id: true, organizationName: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } },
    },
  });
  // A missing meeting and one the viewer may not open look the same.
  if (!m || !canAccessMeeting(user, m)) notFound();
  const actorIds = Array.from(new Set(m.events.map((e) => e.actorId).filter((x): x is string => !!x)));
  const actors = new Map((actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true } }) : []).map((a) => [a.id, a.displayName]));
  const now = new Date();
  const manage = canManageMeeting(user, m);
  const mine = m.participants.find((p) => p.userId === user.id);
  const gaveUp = syncGaveUp(m);
  const path = `/meetings/${m.id}`;
  return (
    <Shell>
      <PageHeader title={m.title} crumbs={[{ label: "Meetings", href: "/meetings" }, { label: m.title }]} description={formatMeetingRange(m.startsAt, m.endsAt, APP_TIME_ZONE)} actions={manage && canEditMeeting(m, now) ? <Link className="btn" href={`${path}/edit`}>Change</Link> : undefined} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="grid-2">
        <section className="card" aria-labelledby="mt-h">
          <div className="card-head"><h2 id="mt-h">Meeting</h2><MeetingStatusBadge status={m.status} /></div>
          <dl className="kv">
            <dt>Meeting owner</dt><dd>{MEETING_OWNER_NAME}{m.googleOrganizerEmail ? <span className="sub-line muted">Google Calendar organizer: {m.googleOrganizerEmail}</span> : null}</dd>
            <dt>Created by</dt><dd>{m.organizerId === user.id ? "You" : m.organizer.displayName}</dd>
            <dt>Google Meet</dt>
            <dd>{m.status === "CANCELLED" ? "Cancelled" : m.meetUrl ? <a href={m.meetUrl} target="_blank" rel="noopener noreferrer">Join the meeting</a> : m.syncStatus === "SKIPPED" ? "Not available: Google Calendar is not set up for the company yet" : "The link appears here when Google has created it"}</dd>
            <dt>Calendar</dt><dd>{syncLabel(m.syncStatus, gaveUp)}{manage && m.syncError && m.syncStatus === "FAILED" ? <span className="sub-line muted">{m.syncError}</span> : null}</dd>
            {m.lead && canAccessDealLink(user, m.lead) && (<><dt>Deal</dt><dd><Link href={`/deals/${m.lead.id}`}>{m.lead.organizationName}</Link></dd></>)}
          </dl>
          {m.agenda && <><h3>Agenda</h3><p className="pre-wrap">{m.agenda}</p></>}
          {m.outcome && <><h3>{m.status === "CANCELLED" ? "Reason for cancelling" : "Outcome"}</h3><p className="pre-wrap">{m.outcome}</p></>}
          {m.status === "COMPLETED" && <p><Link className="btn quiet sm" href={`/decisions/new?meetingId=${m.id}`}>Record a decision from this meeting</Link></p>}
          {manage && m.syncStatus !== "SYNCED" && m.syncStatus !== "SKIPPED" && (
            <form action={retryCalendar}><input type="hidden" name="id" value={m.id} /><SubmitButton className="btn ghost">Send to Google Calendar again</SubmitButton></form>
          )}
        </section>

        <section className="card" aria-labelledby="pp-h">
          <div className="card-head"><h2 id="pp-h">People</h2></div>
          <ul className="list">
            {m.participants.map((p) => (
              <li key={p.email}><div className="grow">{p.name}<span className="sub-line muted">{p.userId ? (p.userId === m.organizerId ? "Created the meeting" : "Colleague") : `Outside guest · ${p.email}`}</span></div><span className="muted">{p.userId === m.organizerId ? "Host" : p.userId ? RESP[p.response] : "Invited by email"}</span></li>
            ))}
          </ul>
          <p className="muted">Answers are a courtesy to whoever created the meeting. They do not prove attendance.</p>
          {canRespond(user, m) && m.status === "SCHEDULED" && (
            <form action={respondToMeeting} className="btn-row">
              <input type="hidden" name="id" value={m.id} />
              <SubmitButton name="answer" value="ACCEPTED" aria-pressed={mine?.response === "ACCEPTED"}>I will attend</SubmitButton>
              <SubmitButton className="btn ghost" name="answer" value="DECLINED" aria-pressed={mine?.response === "DECLINED"}>I cannot attend</SubmitButton>
            </form>
          )}
        </section>
      </div>

      {manage && m.status === "SCHEDULED" && (
        <section className="card" aria-labelledby="out-h">
          <div className="card-head"><h2 id="out-h">After the meeting</h2></div>
          {canCompleteMeeting(m, now) ? (
            <form action={completeMeeting} className="form-narrow">
              <input type="hidden" name="id" value={m.id} />
              <Field id="outcome" label="What was decided or agreed?" required hint={m.lead ? "Also added to the deal's history. If someone must act, create a task for them." : "If someone must act, create a task for them."}>
                <textarea id="outcome" name="outcome" rows={4} maxLength={MAX_OUTCOME} required />
              </Field>
              <div className="btn-row"><SubmitButton>Record outcome</SubmitButton></div>
            </form>
          ) : <p className="muted">The outcome can be recorded once the meeting has started.</p>}
          {canMarkMissed(m, now) && (
            <form action={markMeetingMissed} className="form-narrow">
              <input type="hidden" name="id" value={m.id} />
              <Field id="missed-note" label="It did not take place" hint="Optional note, for example why."><input id="missed-note" name="outcome" type="text" maxLength={MAX_REASON} /></Field>
              <div className="btn-row"><SubmitButton className="btn ghost">Record as not held</SubmitButton></div>
            </form>
          )}
        </section>
      )}

      {manage && canCancelMeeting(m) && (
        <section className="card" aria-labelledby="can-h">
          <div className="card-head"><h2 id="can-h">Cancel this meeting</h2></div>
          <form action={cancelMeeting} className="form-narrow">
            <input type="hidden" name="id" value={m.id} />
            <Field id="reason" label="Reason" required hint="Everyone invited is told, and Google removes it from their calendars."><input id="reason" name="reason" type="text" maxLength={MAX_REASON} required /></Field>
            <div className="btn-row"><ConfirmSubmit label="Cancel meeting" title="Cancel this meeting?" message="Everyone invited is told and the calendar event is deleted. This cannot be undone." confirmLabel="Cancel meeting" danger /></div>
          </form>
        </section>
      )}

      <section aria-labelledby="hist-h">
        <div className="section-head"><h2 id="hist-h">History</h2></div>
        <div className="table-wrap"><ul className="list">{m.events.map((e) => (
          <li key={e.id}><div className="grow">{EVENT_LABEL[e.type] ?? e.type}{e.note ? <span className="sub-line muted">{e.note}</span> : null}<span className="sub-line muted">{e.actorId ? `${actors.get(e.actorId) ?? "Someone"} · ` : "Automatic · "}{fmtDateTime(e.createdAt)}</span></div></li>
        ))}</ul></div>
      </section>
    </Shell>
  );
}

const EVENT_LABEL: Record<string, string> = {
  scheduled: "Scheduled", rescheduled: "Moved", changed: "Changed", cancelled: "Cancelled", completed: "Outcome recorded", missed: "Recorded as not held",
  accepted: "A colleague will attend", declined: "A colleague cannot attend", calendar_created: "Added to the company Google Calendar", calendar_failed: "Google Calendar failed", calendar_retry: "Sent to Google Calendar again",
};

