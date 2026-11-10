import type { Prisma } from "@prisma/client";

/**
 * Company Pulse rules. Pure: no database, no session, so who may see, write and publish is unit tested.
 *
 *  - READ: every signed-in employee sees PUBLISHED updates, and SCHEDULED ones whose time has come. Nothing else.
 *  - WRITE: the Administrator, and people the Administrator named as contributors. A contributor drafts and edits their OWN drafts
 *    and submits them for review. A contributor can never publish, schedule or archive.
 *  - PUBLISH / SCHEDULE / ARCHIVE: Administrator only. Publishing is the approval: it is the only way text becomes company-wide.
 *  - Suggested updates (project milestones) are created IN_REVIEW with business-level text only. Nothing from a project is shown to
 *    the company until the Administrator publishes it.
 */

export const PULSE_CATEGORIES = ["COMPANY", "PROJECT", "CLIENT", "MEETING", "MILESTONE", "PEOPLE", "ANNOUNCEMENT", "IMPORTANT"] as const;
export type PulseCategory = (typeof PULSE_CATEGORIES)[number];
export const PULSE_STATUSES = ["DRAFT", "IN_REVIEW", "SCHEDULED", "PUBLISHED", "ARCHIVED"] as const;
export type PulseStatus = (typeof PULSE_STATUSES)[number];

export const CATEGORY_LABEL: Record<PulseCategory, string> = {
  COMPANY: "Company", PROJECT: "Project", CLIENT: "Client", MEETING: "Meeting", MILESTONE: "Milestone",
  PEOPLE: "People", ANNOUNCEMENT: "Announcement", IMPORTANT: "Important",
};
/** Emoji kept beside the text label; never the only signal. */
export const CATEGORY_EMOJI: Record<PulseCategory, string> = {
  COMPANY: "🏢", PROJECT: "🚀", CLIENT: "🤝", MEETING: "📅", MILESTONE: "🎯", PEOPLE: "👥", ANNOUNCEMENT: "📢", IMPORTANT: "🔔",
};
export const STATUS_LABEL: Record<PulseStatus, string> = {
  DRAFT: "Draft", IN_REVIEW: "Waiting for review", SCHEDULED: "Scheduled", PUBLISHED: "Published", ARCHIVED: "Archived",
};
export const categoryLabel = (c: string): string => (Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, c) ? CATEGORY_LABEL[c as PulseCategory] : c);
export const categoryEmoji = (c: string): string => (Object.prototype.hasOwnProperty.call(CATEGORY_EMOJI, c) ? CATEGORY_EMOJI[c as PulseCategory] : "📢");
export const pulseStatusLabel = (s: string): string => (Object.prototype.hasOwnProperty.call(STATUS_LABEL, s) ? STATUS_LABEL[s as PulseStatus] : s);

export const MAX_TITLE = 140;
export const MIN_TITLE = 3;
export const MAX_SUMMARY = 1000;

export type PulseViewer = { id: string; systemRole?: string | null };
export type PulseRow = { status: string; authorId: string; publishAt: Date | null };

export const isPulseAdmin = (u: PulseViewer): boolean => u.systemRole === "ADMIN";

// ---- Reading ---------------------------------------------------------------------------------------------

/** Visible to the whole company right now. A SCHEDULED update becomes visible by the clock: no background job is needed. */
export function isLive(r: Pick<PulseRow, "status" | "publishAt">, now: Date): boolean {
  if (r.status === "PUBLISHED") return true;
  return r.status === "SCHEDULED" && !!r.publishAt && r.publishAt.getTime() <= now.getTime();
}

/** The feed every employee sees. */
export function livePulseWhere(now: Date): Prisma.PulseUpdateWhereInput {
  return { OR: [{ status: "PUBLISHED" }, { status: "SCHEDULED", publishAt: { lte: now } }] };
}

/** Workspace list for writers: the Administrator sees all, a contributor sees their own. */
export function manageablePulseWhere(u: PulseViewer, isContributor: boolean): Prisma.PulseUpdateWhereInput {
  if (isPulseAdmin(u)) return {};
  if (isContributor) return { authorId: u.id };
  return { id: { in: [] } };
}

// ---- Writing ---------------------------------------------------------------------------------------------

export function canWritePulse(u: PulseViewer, isContributor: boolean): boolean {
  return isPulseAdmin(u) || isContributor;
}

/** Edit: the Administrator any row; a contributor only their own DRAFT. */
export function canEditPulse(u: PulseViewer, isContributor: boolean, r: PulseRow): boolean {
  if (isPulseAdmin(u)) return true;
  return isContributor && r.authorId === u.id && r.status === "DRAFT";
}

export type PulseAction = "submit" | "withdraw" | "publish" | "schedule" | "archive" | "restore" | "unpublish";

const ADMIN_FROM: Record<PulseAction, { from: PulseStatus[]; to: PulseStatus }> = {
  submit: { from: ["DRAFT"], to: "IN_REVIEW" },
  withdraw: { from: ["IN_REVIEW"], to: "DRAFT" },
  publish: { from: ["DRAFT", "IN_REVIEW", "SCHEDULED"], to: "PUBLISHED" },
  schedule: { from: ["DRAFT", "IN_REVIEW", "SCHEDULED"], to: "SCHEDULED" },
  unpublish: { from: ["PUBLISHED", "SCHEDULED"], to: "DRAFT" },
  archive: { from: ["DRAFT", "IN_REVIEW", "SCHEDULED", "PUBLISHED"], to: "ARCHIVED" },
  restore: { from: ["ARCHIVED"], to: "DRAFT" },
};

export type PulseDecision = { ok: true; to: PulseStatus } | { ok: false; message: string };

/** What may this person do to this row, and where does it go. Guarded again by a status-checked write in the action. */
export function decidePulseAction(u: PulseViewer, isContributor: boolean, r: PulseRow, action: string, publishAt?: Date | null, now: Date = new Date()): PulseDecision {
  if (!Object.prototype.hasOwnProperty.call(ADMIN_FROM, action)) return { ok: false, message: "That action is not valid." };
  const a = action as PulseAction;
  const rule = ADMIN_FROM[a];
  const admin = isPulseAdmin(u);
  const ownDraftHelper = isContributor && r.authorId === u.id && (a === "submit" || a === "withdraw");
  if (!admin && !ownDraftHelper) {
    return { ok: false, message: "Only the Administrator can publish, schedule or archive company updates." };
  }
  if (!(rule.from as string[]).includes(r.status)) return { ok: false, message: `A ${pulseStatusLabel(r.status).toLowerCase()} update cannot be changed that way.` };
  if (a === "schedule") {
    if (!publishAt) return { ok: false, message: "Choose when it should be published." };
    if (publishAt.getTime() <= now.getTime()) return { ok: false, message: "Choose a time in the future, or publish it now." };
  }
  return { ok: true, to: rule.to };
}

// ---- Validation ------------------------------------------------------------------------------------------

export type PulseInput = {
  title: string; summary: string; category: string; eventAt: string; eventTime: string;
  linkUrl: string; linkLabel: string; projectId: string; clientId: string; departmentId: string;
};
export type PulseClean = {
  title: string; summary: string; category: PulseCategory; eventAt: Date; eventTime: string | null;
  linkUrl: string | null; linkLabel: string | null; projectId: string | null; clientId: string | null; departmentId: string | null;
};

/** Only http(s) addresses, no embedded password, no spaces. Returns the normalised address or null. */
export function safeHttpUrl(v: string): string | null {
  const t = v.trim();
  if (!t || t.length > 500 || /\s/.test(t)) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch { return null; }
}

function dateOnly(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

export function validatePulse(i: PulseInput): { ok: true; value: PulseClean } | { ok: false; message: string } {
  const title = i.title.trim().replace(/\s+/g, " ");
  const summary = i.summary.trim();
  if (title.length < MIN_TITLE) return { ok: false, message: `Give the update a title (at least ${MIN_TITLE} characters).` };
  if (title.length > MAX_TITLE) return { ok: false, message: `The title is too long (max ${MAX_TITLE}).` };
  if (!summary) return { ok: false, message: "Add a short description." };
  if (summary.length > MAX_SUMMARY) return { ok: false, message: `The description is too long (max ${MAX_SUMMARY}).` };
  if (!(PULSE_CATEGORIES as readonly string[]).includes(i.category)) return { ok: false, message: "Choose a category." };
  const eventAt = dateOnly(i.eventAt);
  if (!eventAt) return { ok: false, message: "Choose a valid date." };
  const eventTime = i.eventTime.trim();
  if (eventTime.length > 40) return { ok: false, message: "The time note is too long (max 40)." };
  let linkUrl: string | null = null;
  if (i.linkUrl.trim()) {
    linkUrl = safeHttpUrl(i.linkUrl);
    if (!linkUrl) return { ok: false, message: "Enter a full web address starting with http:// or https://, with no username or password." };
  }
  const linkLabel = i.linkLabel.trim();
  if (linkLabel.length > 80) return { ok: false, message: "The link label is too long (max 80)." };
  return {
    ok: true,
    value: {
      title, summary, category: i.category as PulseCategory, eventAt, eventTime: eventTime || null,
      linkUrl, linkLabel: linkUrl ? linkLabel || null : null,
      projectId: i.projectId || null, clientId: i.clientId || null, departmentId: i.departmentId || null,
    },
  };
}

// ---- Day groups for the feed -----------------------------------------------------------------------------

export type DayGroup = "upcoming" | "today" | "yesterday" | "week" | "earlier";
export const DAY_GROUP_LABEL: Record<DayGroup, string> = {
  upcoming: "Coming up", today: "Today", yesterday: "Yesterday", week: "Earlier this week", earlier: "Earlier",
};
const DAY = 86_400_000;

/** `eventDay` and `today` are YYYY-MM-DD. */
export function dayGroup(eventDay: string, today: string): DayGroup {
  const e = Date.parse(`${eventDay}T00:00:00Z`);
  const t = Date.parse(`${today}T00:00:00Z`);
  const diff = Math.round((e - t) / DAY);
  if (diff > 0) return "upcoming";
  if (diff === 0) return "today";
  if (diff === -1) return "yesterday";
  if (diff >= -6) return "week";
  return "earlier";
}

/** "Today", "Tomorrow", "Yesterday" or the date: the line under a title. */
export function relativeDay(eventDay: string, today: string, fmt: (d: Date) => string): string {
  const diff = Math.round((Date.parse(`${eventDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return fmt(new Date(`${eventDay}T00:00:00Z`));
}

/** Group rows in display order: upcoming (soonest first), then today, yesterday, this week, earlier (newest first). */
export function groupFeed<T extends { eventDay: string }>(rows: T[], today: string): { group: DayGroup; label: string; rows: T[] }[] {
  const order: DayGroup[] = ["upcoming", "today", "yesterday", "week", "earlier"];
  const by = new Map<DayGroup, T[]>();
  for (const r of rows) {
    const g = dayGroup(r.eventDay, today);
    by.set(g, [...(by.get(g) ?? []), r]);
  }
  return order.filter((g) => by.has(g)).map((g) => {
    const list = [...(by.get(g) ?? [])].sort((a, b) => (g === "upcoming" ? a.eventDay.localeCompare(b.eventDay) : b.eventDay.localeCompare(a.eventDay)));
    return { group: g, label: DAY_GROUP_LABEL[g], rows: list };
  });
}

// ---- Suggestions from projects ---------------------------------------------------------------------------

export type SuggestedPulse = {
  sourceKey: string; category: PulseCategory; title: string; summary: string; progressPct: number | null;
};

/**
 * Business-level text only: the project name, the delivering department and a percentage. No description, no people, no client,
 * no dates beyond today. They are suggestions: the Administrator reads and publishes them, or discards them.
 */
export function suggestProjectStarted(p: { id: string; name: string; departmentName: string }): SuggestedPulse {
  return {
    sourceKey: `project:${p.id}:started`, category: "PROJECT", progressPct: null,
    title: `New project started: ${p.name}`.slice(0, 140),
    summary: `${p.departmentName} has started work on ${p.name}.`,
  };
}
export function suggestProjectProgress(p: { id: string; name: string; departmentName: string }, point: number): SuggestedPulse | null {
  if (point !== 25 && point !== 50 && point !== 75) return null; // 100% is announced when the project is completed
  return {
    sourceKey: `project:${p.id}:progress:${point}`, category: "MILESTONE", progressPct: point,
    title: `${p.name} reached ${point}%`.slice(0, 140),
    summary: `${p.departmentName} has reached ${point}% of the planned milestones on ${p.name}.`,
  };
}
export function suggestProjectCompleted(p: { id: string; name: string; departmentName: string }): SuggestedPulse {
  return {
    sourceKey: `project:${p.id}:completed`, category: "PROJECT", progressPct: 100,
    title: `Project completed: ${p.name}`.slice(0, 140),
    summary: `${p.departmentName} has completed ${p.name}.`,
  };
}

// ---- Scheduling ----------------------------------------------------------------------------------------------

/** The instant at which the wall clock in `timeZone` reads `date` `time` (YYYY-MM-DD, HH:MM). Null when either is malformed. */
export function zonedInstant(date: string, time: string, timeZone: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const guess = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(guess) || new Date(guess).toISOString().slice(0, 10) !== date) return null;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const offsetAt = (t: number): number => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}
