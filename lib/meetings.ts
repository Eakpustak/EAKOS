import type { Prisma } from "@prisma/client";
import { validEmail } from "./leads";

/**
 * V3 slice 6.1: meetings. Pure rules: no database, no session, no clock (callers pass `now`), no network.
 *
 * WORKFLOWS.md section 4 and RULES 6: a meeting has an organizer, people, a time and a purpose; being invited is NOT acknowledgement and
 * does not prove attendance; the outcome is recorded by a person (completed, cancelled, missed); nothing is closed silently.
 *
 * Who sees a meeting: the organizer and the colleagues invited. Nobody else (deny by default). Department membership, the Sales head,
 * the Administrator role and linked deals/projects grant nothing here. Outside guests (a client's contact) get only the Google invite.
 */

export const MAX_TITLE = 120;
export const MAX_AGENDA = 2000;
export const MAX_OUTCOME = 4000;
export const MAX_REASON = 500;
export const MAX_GUESTS = 10;
export const MAX_COLLEAGUES = 40;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 8 * 60;
export const MAX_DAYS_AHEAD = 366;
/** A meeting may start a little in the past, so "starting right now" is not refused because of a slow form. */
export const PAST_GRACE_MINUTES = 5;

export const MEETING_STATUSES = ["SCHEDULED", "COMPLETED", "CANCELLED", "MISSED"] as const;
export type MeetingStatusKey = (typeof MEETING_STATUSES)[number];
export const MEETING_STATUS_LABEL: Record<MeetingStatusKey, string> = {
  SCHEDULED: "Scheduled", COMPLETED: "Completed", CANCELLED: "Cancelled", MISSED: "Did not take place",
};
export function meetingStatusLabel(s: string): string {
  return Object.prototype.hasOwnProperty.call(MEETING_STATUS_LABEL, s) ? MEETING_STATUS_LABEL[s as MeetingStatusKey] : s;
}

// ---- Time: the form is typed in the company timezone and stored once, in UTC --------------------------------------------------------

/** Offset (ms) of `tz` from UTC at the instant `at`. Positive east of Greenwich. */
export function zoneOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * "2026-11-13T15:30" typed in `tz` -> the UTC instant, or null when it is not a real local time (bad format, 31 February, or a time that
 * does not exist because the clock jumped forward). An ambiguous time (clock went back) takes the first occurrence.
 */
export function parseLocalDateTime(v: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || check.getUTCHours() !== h || check.getUTCMinutes() !== mi) return null;
  let guess = naive - zoneOffsetMs(new Date(naive), tz);
  guess = naive - zoneOffsetMs(new Date(guess), tz); // second pass settles the offset across a daylight-saving change
  const out = new Date(guess);
  // Round-trip: the instant must read back as the same local wall time, or the time does not exist in this zone.
  const back = new Date(guess + zoneOffsetMs(out, tz));
  return back.getTime() === naive ? out : null;
}

/** An instant as the value of a `datetime-local` input in `tz` ("2026-11-13T15:30"). */
export function toLocalInput(d: Date, tz: string): string {
  const x = new Date(d.getTime() + zoneOffsetMs(d, tz));
  return x.toISOString().slice(0, 16);
}

export function formatMeetingRange(startsAt: Date, endsAt: Date, tz: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: tz }).format(startsAt);
  const t = (d: Date) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(d);
  const sameDay = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(startsAt) === new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(endsAt);
  return sameDay ? `${day}, ${t(startsAt)} to ${t(endsAt)}` : `${day} ${t(startsAt)} to ${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: tz }).format(endsAt)} ${t(endsAt)}`;
}

// ---- Input ----------------------------------------------------------------------------------------------------------------------------

export type MeetingForm = {
  title: string; agenda: string; start: string; durationMinutes: string; guests: string; colleagueIds: string[];
};
export type MeetingValue = {
  title: string; agenda: string | null; startsAt: Date; endsAt: Date; guests: { email: string; name: string }[]; colleagueIds: string[];
};
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const clean = (v: string) => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

/** One address per entry, split on comma, semicolon, space or newline. Lower-cased, de-duplicated. "Name <a@b.co>" is not accepted: plain addresses only. */
export function parseGuestEmails(raw: string): Checked<{ email: string; name: string }[]> {
  const parts = clean(raw).split(/[\s,;]+/).filter(Boolean);
  const seen = new Set<string>();
  const out: { email: string; name: string }[] = [];
  for (const p of parts) {
    const email = p.toLowerCase();
    if (!validEmail(email)) return { ok: false, error: `"${p.slice(0, 60)}" is not a valid email address.` };
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, name: email.split("@")[0] });
  }
  if (out.length > MAX_GUESTS) return { ok: false, error: `Invite at most ${MAX_GUESTS} outside guests.` };
  return { ok: true, value: out };
}

export function validateMeeting(f: MeetingForm, now: Date, tz: string, opts: { isEdit?: boolean } = {}): Checked<MeetingValue> {
  const title = clean(f.title);
  if (!title) return { ok: false, error: "Enter a title." };
  if (title.length > MAX_TITLE) return { ok: false, error: `The title can be at most ${MAX_TITLE} characters.` };
  const agenda = clean(f.agenda);
  if (agenda.length > MAX_AGENDA) return { ok: false, error: `The agenda can be at most ${MAX_AGENDA} characters.` };

  const startsAt = parseLocalDateTime(f.start, tz);
  if (!startsAt) return { ok: false, error: "Choose a valid start date and time." };
  const minutes = Number(f.durationMinutes);
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return { ok: false, error: `The length must be between ${MIN_MINUTES} minutes and ${MAX_MINUTES / 60} hours.` };
  if (startsAt.getTime() < now.getTime() - PAST_GRACE_MINUTES * 60_000) return { ok: false, error: "The start time has already passed." };
  if (startsAt.getTime() > now.getTime() + MAX_DAYS_AHEAD * 86_400_000) return { ok: false, error: `Schedule at most ${MAX_DAYS_AHEAD} days ahead.` };
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);

  const guests = parseGuestEmails(f.guests);
  if (!guests.ok) return guests;
  const ids = [...new Set(f.colleagueIds.map((x) => x.trim()).filter(Boolean))];
  if (ids.length > MAX_COLLEAGUES) return { ok: false, error: `Invite at most ${MAX_COLLEAGUES} colleagues.` };
  if (ids.length + guests.value.length === 0 && !opts.isEdit) return { ok: false, error: "Invite at least one other person." };
  return { ok: true, value: { title, agenda: agenda || null, startsAt, endsAt, guests: guests.value, colleagueIds: ids } };
}

export function validateReason(v: string, label = "a reason"): Checked<string> {
  const r = clean(v);
  if (!r) return { ok: false, error: `Give ${label}.` };
  if (r.length > MAX_REASON) return { ok: false, error: `Keep it to ${MAX_REASON} characters.` };
  return { ok: true, value: r };
}

export function validateOutcome(v: string, required: boolean): Checked<string | null> {
  const o = clean(v);
  if (!o) return required ? { ok: false, error: "Write what was decided or agreed." } : { ok: true, value: null };
  if (o.length > MAX_OUTCOME) return { ok: false, error: `Keep the outcome to ${MAX_OUTCOME} characters.` };
  return { ok: true, value: o };
}

// ---- Access ---------------------------------------------------------------------------------------------------------------------------

export type MeetingViewer = { id: string; systemRole?: string };
export type MeetingLike = { organizerId: string; participants: { userId: string | null }[] };

export function isOrganizer(u: MeetingViewer, m: Pick<MeetingLike, "organizerId">): boolean {
  return m.organizerId === u.id;
}
export function canAccessMeeting(u: MeetingViewer, m: MeetingLike): boolean {
  return m.organizerId === u.id || u.systemRole === "ADMIN" || m.participants.some((p) => p.userId === u.id);
}
/**
 * Change, reschedule, cancel, record the outcome, retry the calendar: the person who CREATED the meeting in EAK OS (`organizerId` is the creator;
 * the real Google organizer is always the company account) or an administrator. Everyone else is refused on the server.
 */
export function canManageMeeting(u: MeetingViewer, m: Pick<MeetingLike, "organizerId">): boolean {
  return m.organizerId === u.id || u.systemRole === "ADMIN";
}
/** The company that owns every meeting in Google Calendar. */
export const MEETING_OWNER_NAME = (process.env.COMPANY_NAME || "EAK PUSTAK").trim() || "EAK PUSTAK";
/** Answer an invitation: a colleague answers for themselves only; the organizer never answers for someone else. */
export function canRespond(u: MeetingViewer, m: MeetingLike): boolean {
  return m.organizerId !== u.id && m.participants.some((p) => p.userId === u.id);
}

export function visibleMeetingWhere(u: MeetingViewer): Prisma.MeetingWhereInput {
  return { OR: [{ organizerId: u.id }, { participants: { some: { userId: u.id } } }] };
}

// ---- Lifecycle ------------------------------------------------------------------------------------------------------------------------

export type MeetingState = { status: string; startsAt: Date; endsAt: Date };

export function hasStarted(m: MeetingState, now: Date): boolean { return m.startsAt.getTime() <= now.getTime(); }
export function hasEnded(m: MeetingState, now: Date): boolean { return m.endsAt.getTime() <= now.getTime(); }
export function isOpenMeeting(m: Pick<MeetingState, "status">): boolean { return m.status === "SCHEDULED"; }

/** Change or reschedule: only a scheduled meeting that has not ended. */
export function canEditMeeting(m: MeetingState, now: Date): boolean { return m.status === "SCHEDULED" && !hasEnded(m, now); }
/** Cancel: any scheduled meeting, including one that is running or ended without an outcome (it did not happen, or the organizer says so). */
export function canCancelMeeting(m: MeetingState): boolean { return m.status === "SCHEDULED"; }
/** Complete: only once it has started (an outcome for a meeting that has not begun would be invented). */
export function canCompleteMeeting(m: MeetingState, now: Date): boolean { return m.status === "SCHEDULED" && hasStarted(m, now); }
/** "Did not take place": only after the planned end, so a meeting still in the future is cancelled, not missed. */
export function canMarkMissed(m: MeetingState, now: Date): boolean { return m.status === "SCHEDULED" && hasEnded(m, now); }

/** A scheduled meeting that ended and still has no outcome: shown to the organizer until they decide. Never closed automatically. */
export function needsOutcome(m: MeetingState, now: Date): boolean { return m.status === "SCHEDULED" && hasEnded(m, now); }

export type Bucket = "now" | "upcoming" | "needs_outcome" | "past";
export function bucketOf(m: MeetingState, now: Date): Bucket {
  if (m.status !== "SCHEDULED") return "past";
  if (hasEnded(m, now)) return "needs_outcome";
  return hasStarted(m, now) ? "now" : "upcoming";
}

// ---- What changed (history lines and who to tell) -------------------------------------------------------------------------------------

export type MeetingSnapshot = { title: string; agenda: string | null; startsAt: Date; endsAt: Date };
export function meetingChanges(before: MeetingSnapshot, after: MeetingSnapshot): { time: boolean; title: boolean; agenda: boolean; any: boolean } {
  const time = before.startsAt.getTime() !== after.startsAt.getTime() || before.endsAt.getTime() !== after.endsAt.getTime();
  const title = before.title !== after.title;
  const agenda = (before.agenda ?? "") !== (after.agenda ?? "");
  return { time, title, agenda, any: time || title || agenda };
}

/** Who is added and who is removed when the invited list changes. Keyed by lower-cased email. */
export function diffPeople(before: { email: string }[], after: { email: string }[]): { added: string[]; removed: string[]; kept: string[] } {
  const b = new Set(before.map((p) => p.email.toLowerCase())), a = new Set(after.map((p) => p.email.toLowerCase()));
  return { added: [...a].filter((e) => !b.has(e)), removed: [...b].filter((e) => !a.has(e)), kept: [...a].filter((e) => b.has(e)) };
}

// ---- Reminder -------------------------------------------------------------------------------------------------------------------------

export const DEFAULT_REMINDER_MINUTES = 30;
export function reminderMinutes(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 5 && n <= 24 * 60 ? n : DEFAULT_REMINDER_MINUTES;
}
/** Due once: scheduled, not yet reminded, starting within the window and not already started. */
export function reminderDue(m: MeetingState & { reminderSentAt: Date | null }, now: Date, minutes: number): boolean {
  if (m.status !== "SCHEDULED" || m.reminderSentAt) return false;
  const ms = m.startsAt.getTime() - now.getTime();
  return ms > 0 && ms <= minutes * 60_000;
}

// ---- Calendar sync schedule (retry with back-off, then stop and tell the organizer) ----------------------------------------------------

export const MAX_SYNC_ATTEMPTS = 8;
const BACKOFF_START_MS = 60_000, BACKOFF_CAP_MS = 60 * 60_000;
export function syncBackoffMs(attempts: number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_START_MS * 2 ** Math.max(0, attempts - 1));
}
export type SyncState = { version: number; syncedVersion: number; syncAttempts: number; syncAttemptedAt: Date | null };
/** A meeting needs a Google update when Google has not heard its latest version, and it is not waiting out a back-off or given up. */
export function syncDue(m: SyncState, now: Date): boolean {
  if (m.syncedVersion >= m.version) return false;
  if (m.syncAttempts >= MAX_SYNC_ATTEMPTS) return false;
  if (!m.syncAttemptedAt || m.syncAttempts === 0) return true;
  return now.getTime() - m.syncAttemptedAt.getTime() >= syncBackoffMs(m.syncAttempts);
}
export function syncGaveUp(m: Pick<SyncState, "syncedVersion" | "version" | "syncAttempts">): boolean {
  return m.syncedVersion < m.version && m.syncAttempts >= MAX_SYNC_ATTEMPTS;
}

export const SYNC_LABEL: Record<string, string> = {
  PENDING: "Sending to Google Calendar", SYNCED: "On Google Calendar", FAILED: "Google Calendar failed, will retry", SKIPPED: "Not on Google Calendar (not set up)",
};
export function syncLabel(s: string, gaveUp = false): string {
  if (gaveUp) return "Google Calendar failed, retries stopped";
  return Object.prototype.hasOwnProperty.call(SYNC_LABEL, s) ? SYNC_LABEL[s] : s;
}

// ---- Wording of notices (titles only: no agenda, no outcome, no outside guest's address) ----------------------------------------------

const short = (v: string, n = 80) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);
export const meetingNotice = {
  invited: (title: string, when: string) => `Invited: ${short(title)} (${when})`,
  rescheduled: (title: string, when: string) => `Meeting moved: ${short(title)} (${when}). Please confirm again`,
  changed: (title: string) => `Meeting updated: ${short(title)}`,
  removed: (title: string) => `You were removed from the meeting: ${short(title)}`,
  cancelled: (title: string) => `Meeting cancelled: ${short(title)}`,
  reminder: (title: string, when: string) => `Starting soon: ${short(title)} (${when})`,
  accepted: (name: string, title: string) => `${short(name, 40)} will attend: ${short(title)}`,
  declined: (name: string, title: string) => `${short(name, 40)} cannot attend: ${short(title)}`,
  syncFailed: (title: string) => `The Google Calendar invite for "${short(title, 60)}" could not be sent. Open the meeting to retry`,
};

/** Interaction line for the deal's timeline when a meeting is held (outcome shortened; the full text stays on the meeting). */
export function dealMeetingNote(title: string, outcome: string | null, actor: string): string {
  const o = outcome ? ` Outcome: ${short(outcome, 300)}` : "";
  return `${short(actor, 60)} held the meeting "${short(title, 100)}".${o}`;
}
export function dealMeetingScheduledNote(title: string, when: string, actor: string): string {
  return `${short(actor, 60)} scheduled the meeting "${short(title, 100)}" for ${when}.`;
}
