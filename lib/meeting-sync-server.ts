import { db } from "./db";
import { appBaseUrl } from "./mail";
import { GoogleError, syncEvent, type FetchLike, type GoogleConfig } from "./google-calendar";
import { loadGoogleConfigAsync, markGoogleBroken } from "./google-config-server";
import { MAX_SYNC_ATTEMPTS, formatMeetingRange, meetingNotice, reminderDue, reminderMinutes, syncDue, syncGaveUp } from "./meetings";

/**
 * V3 slice 6.1: the two background jobs for meetings. Both are safe to run twice or after a restart.
 *
 *  - `runMeetingSync`: every meeting whose latest `version` Google has not heard yet is sent to Google (create, change, or cancel).
 *    A failure never touches the meeting itself: the meeting stays, the organizer is told after the last try (WORKFLOWS: a failed
 *    notification leaves the record intact). Rows are claimed with a conditional update so two workers never send the same one.
 *  - `runMeetingReminders`: once per meeting, tells the invited colleagues it starts soon (in-app; email follows through the notification outbox).
 */
const TZ = () => process.env.APP_TZ || "Asia/Kolkata";
const BATCH = 10;

export type SyncResult = { configured: boolean; synced: number; failed: number; skipped: number };

export async function runMeetingSync(now = new Date(), fetchFn: FetchLike = fetch as unknown as FetchLike, cfgIn?: GoogleConfig | null): Promise<SyncResult> {
  const cfg = cfgIn === undefined ? await loadGoogleConfigAsync() : cfgIn;
  const r: SyncResult = { configured: !!cfg, synced: 0, failed: 0, skipped: 0 };
  // Every action that changes a meeting sets syncStatus back to PENDING (and clears the attempt counters), so "not SYNCED" is the work list.
  // Rows that used up their attempts are left out, so a few stuck meetings can never crowd out new ones.
  const candidates = await db.meeting.findMany({
    where: { syncStatus: { not: "SYNCED" }, syncAttempts: { lt: MAX_SYNC_ATTEMPTS } },
    orderBy: { updatedAt: "asc" }, take: BATCH * 5,
    select: { id: true, version: true, syncedVersion: true, syncAttempts: true, syncAttemptedAt: true },
  });
  const due = candidates.filter((m) => syncDue(m, now)).slice(0, BATCH);

  for (const c of due) {
    if (!cfg) {
      // Not configured: say so on the meeting (it is real in the portal) and leave syncedVersion alone, so setting Google up later sends it.
      await db.meeting.updateMany({ where: { id: c.id, syncedVersion: { lt: c.version } }, data: { syncStatus: "SKIPPED" } });
      r.skipped++;
      continue;
    }
    const claim = await db.meeting.updateMany({
      where: { id: c.id, version: c.version, syncedVersion: { lt: c.version }, syncAttempts: c.syncAttempts },
      data: { syncAttemptedAt: now, syncAttempts: { increment: 1 } },
    });
    if (claim.count !== 1) continue;
    const m = await db.meeting.findUnique({
      where: { id: c.id },
      select: {
        id: true, title: true, agenda: true, startsAt: true, endsAt: true, status: true, version: true, googleEventId: true, meetUrl: true, organizerId: true, syncAttempts: true,
        participants: { select: { email: true, name: true, user: { select: { email: true, displayName: true, status: true } } } },
      },
    });
    if (!m) continue;
    try {
      const base = appBaseUrl();
      const attendees = m.participants
        .filter((p) => !p.user || p.user.status === "ACTIVE")
        .map((p) => ({ email: (p.user?.email ?? p.email).toLowerCase(), name: p.user?.displayName ?? p.name }));
      const out = await syncEvent(cfg, fetchFn, {
        meetingId: m.id, title: m.title, agenda: m.agenda, startsAt: m.startsAt, endsAt: m.endsAt, timeZone: TZ(), attendees,
        portalUrl: base ? `${base}/meetings/${encodeURIComponent(m.id)}` : null, status: m.status, googleEventId: m.googleEventId, meetUrl: m.meetUrl,
      }, now.getTime());
      // Record the version we sent. If the meeting was changed again while we talked to Google, it keeps PENDING (set by that change) and the
      // next pass sends the newer version; the event id and Meet link are saved either way.
      const mark = await db.meeting.updateMany({
        where: { id: m.id, version: m.version },
        data: { syncedVersion: m.version, syncStatus: "SYNCED", syncError: null, googleEventId: out.googleEventId, meetUrl: out.meetUrl, ...(out.organizerEmail ? { googleOrganizerEmail: out.organizerEmail } : {}) },
      });
      if (!m.googleEventId && out.googleEventId) {
        // Audit trail: which Google account actually owns the event, as reported by Google itself.
        await db.meetingEvent.create({ data: { meetingId: m.id, type: "calendar_created", note: out.organizerEmail ? `Event created on the company calendar (${out.organizerEmail})` : "Event created on the company calendar" } }).catch(() => undefined);
      }
      if (mark.count === 0) await db.meeting.updateMany({ where: { id: m.id }, data: { syncedVersion: m.version, syncError: null, googleEventId: out.googleEventId, meetUrl: out.meetUrl, ...(out.organizerEmail ? { googleOrganizerEmail: out.organizerEmail } : {}) } });
      r.synced++;
    } catch (e) {
      const msg = (e instanceof GoogleError ? e.message : e instanceof Error ? `Calendar sync failed: ${e.name}` : "Calendar sync failed").slice(0, 300);
      const retryable = e instanceof GoogleError ? e.retryable : true;
      // A refused refresh token (revoked, or expired in Testing mode) will not heal by itself: flag the connection so an administrator reconnects.
      if (/invalid_grant/.test(msg)) await markGoogleBroken(msg).catch(() => undefined);
      // A request Google refused for good (bad permissions, bad data) is not retried eight times: it stops here and the organizer is told now.
      if (!retryable) await db.meeting.updateMany({ where: { id: m.id }, data: { syncAttempts: MAX_SYNC_ATTEMPTS } });
      await db.meeting.updateMany({ where: { id: m.id }, data: { syncStatus: "FAILED", syncError: msg } });
      const after = await db.meeting.findUnique({ where: { id: m.id }, select: { syncedVersion: true, version: true, syncAttempts: true } });
      if (after && syncGaveUp(after)) {
        await db.$transaction([
          db.notification.create({ data: { userId: m.organizerId, type: "meeting.sync_failed", title: meetingNotice.syncFailed(m.title), meetingId: m.id } }),
          db.meetingEvent.create({ data: { meetingId: m.id, type: "calendar_failed", note: msg } }),
        ]);
      }
      r.failed++;
    }
  }
  return r;
}

export async function runMeetingReminders(now = new Date(), minutes = reminderMinutes(process.env.MEETING_REMINDER_MINUTES)): Promise<number> {
  const rows = await db.meeting.findMany({
    where: { status: "SCHEDULED", reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + minutes * 60_000) } },
    take: 50,
    select: { id: true, title: true, status: true, startsAt: true, endsAt: true, reminderSentAt: true, participants: { select: { userId: true, response: true } }, organizerId: true },
  });
  let sent = 0;
  for (const m of rows) {
    if (!reminderDue(m, now, minutes)) continue;
    // Claim first, so two workers or a restart never remind twice.
    const claim = await db.meeting.updateMany({ where: { id: m.id, status: "SCHEDULED", reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claim.count !== 1) continue;
    const when = formatMeetingRange(m.startsAt, m.endsAt, TZ());
    const people = new Set<string>([m.organizerId, ...m.participants.filter((p) => p.userId && p.response !== "DECLINED").map((p) => p.userId as string)]);
    for (const userId of people) {
      await db.notification.create({ data: { userId, type: "meeting.reminder", title: meetingNotice.reminder(m.title, when), meetingId: m.id } });
    }
    sent++;
  }
  return sent;
}
