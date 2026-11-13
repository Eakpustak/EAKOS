import type { Prisma } from "@prisma/client";
import { DEPT, isHeadOf } from "./dept-rules";

/**
 * Presence tracking for a remote team (docs/PRESENCE.md, slice 7.2). Pure: no DB, no session, no clock of its own.
 *
 * WHAT IT MEASURES: the portal tab sends a small heartbeat every 30 seconds while it is open. The heartbeat says whether the tab is
 * visible AND the person has used the mouse, keyboard, touch or scroll in the last 5 minutes (ACTIVE) or not (AWAY). The server credits the
 * time between two heartbeats to that state. A person with no recent heartbeat is OFFLINE. From that: last seen, last sign-in, first and
 * last seen each day, active and away time each day.
 *
 * WHAT IT CANNOT KNOW: anything outside this portal. Someone coding, on a call or writing in another tool looks AWAY. So these figures show
 * time with the portal open and in use. They are a signal to start a conversation with, not proof of work or of its absence.
 * No keystrokes, screenshots, page contents, window titles, location or other apps are recorded, and nothing here can be made to.
 *
 * UNCONFIRMED by stakeholders (RULES 2.1, 2.3, 2.7, 2.9: deny by default, management overview is not unrestricted access):
 *  - Who may read: the head of Human Resources and the head of Management see everyone; any other department head sees their own
 *    department's people; everyone sees their OWN record. The Administrator role alone sees nothing of anyone else's (RULES 2.7).
 *  - Every employee can open their own page and read exactly what is kept about them. Opening someone else's page is written to the audit log.
 *  - Day totals are kept 180 days, then deleted. The sign-in times older than that stay only in the audit log.
 *  - A day is a calendar day in the company timezone (APP_TZ). A beat that spans midnight is credited to the new day.
 */

export const BEAT_SECONDS = 30;
/** A second beat sooner than this after the last one is ignored (two tabs, a retry): it must not double count. */
export const MIN_BEAT_SECONDS = 20;
/** Longer than this between beats means the portal was closed or the device slept: that time is NOT credited to anyone. */
export const MAX_GAP_SECONDS = 90;
/** No input for this long in a visible tab = AWAY. Sent to the browser, which decides. */
export const IDLE_SECONDS = 300;
/** Seen within this many seconds = shown as ACTIVE or AWAY; older = OFFLINE. */
export const LIVE_SECONDS = 90;
export const RETENTION_DAYS = 180;
export const HISTORY_DAYS = 14;
export const RECENT_LOGINS = 10;
export const MAX_BODY_BYTES = 200;

export type PresenceState = "ACTIVE" | "AWAY";
export type PresenceStatusName = PresenceState | "OFFLINE";
export const PRESENCE_LABEL: Record<PresenceStatusName, string> = { ACTIVE: "Active", AWAY: "Away", OFFLINE: "Offline" };
export const presenceLabel = (s: string): string => (Object.prototype.hasOwnProperty.call(PRESENCE_LABEL, s) ? PRESENCE_LABEL[s as PresenceStatusName] : s);

export const PRESENCE_NOTICE =
  "While the portal is open in your browser it records whether you are using it (active) or not (away), your last sign-in, and the time you were active and away each day. " +
  "Your department head, the head of Human Resources and the head of Management can see this. It does not record what you type, what is on your screen, or anything you do outside this portal.";
export const PRESENCE_LIMITS =
  "This shows time with the portal open and in use. Work in other tools, calls and meetings shows as away or offline, and approved leave is marked but weekends and public holidays are not. Use it to start a conversation, not as proof of work.";

// ---- Access -----------------------------------------------------------------------------------------------

export type PresenceViewer = { id: string; memberships: { departmentId: string; type: string; department?: { slug: string } | null }[] };

/** Role level (`people.presence.read`): leads a department. What they then see is decided by `presenceScope`. */
export function canViewTeamPresence(u: Pick<PresenceViewer, "memberships">): boolean {
  return u.memberships.some((m) => m.type === "HEAD");
}
export type PresenceScope = { all: boolean; departmentIds: string[] };
export function presenceScope(u: PresenceViewer): PresenceScope {
  const heads = u.memberships.filter((m) => m.type === "HEAD");
  const all = isHeadOf(u, DEPT.HR) || isHeadOf(u, DEPT.MANAGEMENT);
  return { all, departmentIds: all ? [] : [...new Set(heads.map((m) => m.departmentId))] };
}
/** Record level: oneself, or someone in the scope above. */
export function maySeePresenceOf(u: PresenceViewer, subject: { id: string; memberships: { departmentId: string }[] }): boolean {
  if (u.id === subject.id) return true;
  const s = presenceScope(u);
  if (s.all) return true;
  return subject.memberships.some((m) => s.departmentIds.includes(m.departmentId));
}
/** Who appears in the team list. Deny by default: a person who leads nothing gets only themselves. */
export function presenceReadWhere(u: PresenceViewer): Prisma.UserWhereInput {
  if (!canViewTeamPresence(u)) return { id: u.id, status: "ACTIVE" };
  const s = presenceScope(u);
  return s.all ? { status: "ACTIVE" } : { status: "ACTIVE", memberships: { some: { departmentId: { in: s.departmentIds } } } };
}

// ---- Input ------------------------------------------------------------------------------------------------

/** `{"state":"active"}` or `{"state":"away"}`; anything else is refused. The browser sends nothing else, and the server would ignore it. */
export function parseBeat(body: unknown): PresenceState | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const s = (body as Record<string, unknown>).state;
  return s === "active" ? "ACTIVE" : s === "away" ? "AWAY" : null;
}

/** Same-site check for the one write endpoint: a request that names another origin is refused. Requests with no Origin header (same-origin GET-less fetch in some browsers) pass on the session alone. */
export function originAllowed(origin: string | null, host: string | null): boolean {
  if (!origin) return true;
  try { return !!host && new URL(origin).host === host; } catch { return false; }
}

// ---- Crediting time ---------------------------------------------------------------------------------------

export type BeatPlan =
  | { kind: "skip" }                                           // too soon, or the clock went backwards: change nothing
  | { kind: "start" }                                          // first beat, or a long silence: mark seen, credit nothing
  | { kind: "credit"; state: PresenceState; seconds: number }; // credit the time since the last beat to this state

export function planBeat(lastSeenAt: Date | null, state: PresenceState, now: Date): BeatPlan {
  if (!lastSeenAt) return { kind: "start" };
  const gap = (now.getTime() - lastSeenAt.getTime()) / 1000;
  if (!(gap >= MIN_BEAT_SECONDS)) return { kind: "skip" }; // also catches NaN and negative gaps
  if (gap > MAX_GAP_SECONDS) return { kind: "start" };
  return { kind: "credit", state, seconds: Math.round(gap) };
}

export function statusOf(row: { lastSeenAt: Date | null; lastState: string } | null | undefined, now: Date): PresenceStatusName {
  if (!row?.lastSeenAt) return "OFFLINE";
  const age = (now.getTime() - row.lastSeenAt.getTime()) / 1000; // a small negative age (clock skew) counts as just seen
  if (age > LIVE_SECONDS) return "OFFLINE";
  return row.lastState === "ACTIVE" ? "ACTIVE" : "AWAY";
}

// ---- Days and wording -------------------------------------------------------------------------------------

export function dayKey(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
}
export function isDayKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Newest first: `today`, the day before, ... `count` days. */
export function lastDays(today: string, count = HISTORY_DAYS): string[] {
  return Array.from({ length: count }, (_, i) => addDays(today, -i));
}
/** The day asked for in the URL, or today. Never a future day, never older than the retention window. */
export function pickDay(raw: string, today: string): string {
  if (!isDayKey(raw) || raw > today || raw < addDays(today, -RETENTION_DAYS)) return today;
  return raw;
}
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Mon 9 Nov" */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return "0m";
  if (s < 60) return "<1m";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "Just now", "12 min ago", "3 h ago", or null when it was more than a day ago (the page then prints the date). */
export function ago(then: Date | null | undefined, now: Date): string | null {
  if (!then) return null;
  const s = Math.floor((now.getTime() - then.getTime()) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return null;
}

export type DayRow = { day: string; firstSeenAt: Date; lastSeenAt: Date; activeSeconds: number; awaySeconds: number };
/** Average ACTIVE seconds over the days in `days` on which the person was seen at all. Null when there were none: never a fake zero. */
export function averageActiveSeconds(rows: Pick<DayRow, "day" | "activeSeconds" | "awaySeconds">[], days: string[]): number | null {
  const set = new Set(days);
  const seen = rows.filter((r) => set.has(r.day) && r.activeSeconds + r.awaySeconds > 0);
  if (seen.length === 0) return null;
  return Math.round(seen.reduce((s, r) => s + r.activeSeconds, 0) / seen.length);
}
/** Active share of the time the portal was open that day, 0-100, or null when it was never open. */
export function activeShare(r: Pick<DayRow, "activeSeconds" | "awaySeconds">): number | null {
  const total = r.activeSeconds + r.awaySeconds;
  return total > 0 ? Math.round((r.activeSeconds / total) * 100) : null;
}
