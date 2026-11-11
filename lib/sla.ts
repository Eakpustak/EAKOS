import { OPEN_STAGES } from "./lead-stages";

/**
 * V3 slice 4.1: the three time limits that decide when work counts as stalled. Pure: no DB, no session, `now` is always passed in.
 *
 * - `ackHours`: hours a receiver has to acknowledge a handover (was only the HANDOVER_ACK_HOURS environment variable).
 * - `dealStageDays`: days an open deal may go without activity before it is stalled. The deal has no "entered this stage" timestamp, so the
 *   clock is `Lead.lastActivityAt` (every stage change, interaction and follow-up already touches it).
 * - `projectUpdateDays`: days an open project may go without an update before it is overdue for one. Nothing reads it until slice 4.2.
 *
 * Precedence for every value: a saved setting, then (acknowledgement only) the environment variable, then the built-in default.
 * The form accepts whole numbers inside the bounds below; `resolveSla` also accepts any positive number inside the bounds, so a test setup
 * can store a few minutes directly in the database (the slice 4.2 gate) without the form ever allowing it.
 */
export type SlaSettings = { ackHours: number; dealStageDays: number; projectUpdateDays: number };
export type SlaField = keyof SlaSettings;
export type SlaSource = "saved" | "env" | "default";
export type SlaGroup = "deals" | "delivery";

export const SLA_DEFAULTS: SlaSettings = { ackHours: 24, dealStageDays: 14, projectUpdateDays: 7 };

type FieldMeta = { key: string; label: string; unit: "hours" | "days"; min: number; max: number; group: SlaGroup; hint: string };

/** `key` is the AppSetting key. `group` decides who may change it: deals -> head of Sales, delivery -> head of Technology. The page is /time-limits, not under /admin, because everything under /admin is Administrator-only (RULES 2.7). */
export const SLA_FIELDS: Record<SlaField, FieldMeta> = {
  dealStageDays: {
    key: "sla.dealStageDays", label: "Days a deal may sit without activity", unit: "days", min: 1, max: 365, group: "deals",
    hint: "After this many days with no activity an open deal (New, Contacted, Qualified, Proposal) shows as stalled.",
  },
  ackHours: {
    key: "sla.ackHours", label: "Hours to acknowledge a handover", unit: "hours", min: 1, max: 720, group: "delivery",
    hint: "A handover still waiting for its receiver after this many hours is flagged as not acknowledged.",
  },
  projectUpdateDays: {
    key: "sla.projectUpdateDays", label: "Days a project may go without an update", unit: "days", min: 1, max: 365, group: "delivery",
    hint: "An open project (Planning or Active) with no update for this long is overdue for one.",
  },
};

export const SLA_FIELD_NAMES = Object.keys(SLA_FIELDS) as SlaField[];
export const SLA_KEYS: string[] = SLA_FIELD_NAMES.map((f) => SLA_FIELDS[f].key);
export const fieldsOf = (g: SlaGroup): SlaField[] => SLA_FIELD_NAMES.filter((f) => SLA_FIELDS[f].group === g);

export type SlaResolved = { values: SlaSettings; source: Record<SlaField, SlaSource> };

function positive(raw: string | undefined | null, max: number): number | null {
  if (raw === undefined || raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= max ? n : null;
}

/** Saved rows (any order, unknown keys ignored) over the environment value over the defaults. A bad saved value is ignored, never trusted. */
export function resolveSla(rows: { key: string; value: string }[], envAckHours?: string | null): SlaResolved {
  const values: SlaSettings = { ...SLA_DEFAULTS };
  const source: Record<SlaField, SlaSource> = { ackHours: "default", dealStageDays: "default", projectUpdateDays: "default" };
  const env = positive(envAckHours, SLA_FIELDS.ackHours.max);
  if (env !== null) { values.ackHours = env; source.ackHours = "env"; }
  for (const f of SLA_FIELD_NAMES) {
    const row = rows.find((r) => r.key === SLA_FIELDS[f].key);
    const n = positive(row?.value, SLA_FIELDS[f].max);
    if (n !== null) { values[f] = n; source[f] = "saved"; }
  }
  return { values, source };
}

export type SlaParse = { ok: true; values: Partial<SlaSettings> } | { ok: false; error: string; field: SlaField };

/** Validates one group's form. Only that group's fields are read, so a Sales head cannot post a delivery value (and the reverse). */
export function parseSlaForm(group: SlaGroup, raw: Record<string, string | undefined>): SlaParse {
  const values: Partial<SlaSettings> = {};
  for (const f of fieldsOf(group)) {
    const m = SLA_FIELDS[f];
    const text = (raw[f] ?? "").trim();
    if (!/^\d{1,4}$/.test(text)) return { ok: false, field: f, error: `${m.label}: enter a whole number of ${m.unit}, from ${m.min} to ${m.max}.` };
    const n = Number(text);
    if (n < m.min || n > m.max) return { ok: false, field: f, error: `${m.label}: enter a whole number of ${m.unit}, from ${m.min} to ${m.max}.` };
    values[f] = n;
  }
  return { ok: true, values };
}

const DAY_MS = 86_400_000;

/** An open deal with no activity for `dealStageDays` or more. Held, won, delivered, completed, lost and cancelled deals are never stalled. */
export function isStalled(deal: { stage: string; lastActivityAt: Date }, now: Date, s: Pick<SlaSettings, "dealStageDays">): boolean {
  if (!(OPEN_STAGES as string[]).includes(deal.stage)) return false;
  return now.getTime() - deal.lastActivityAt.getTime() >= s.dealStageDays * DAY_MS;
}

export const OPEN_PROJECT_STATES: readonly string[] = ["PLANNING", "ACTIVE"];

/** An open project (Planning or Active) whose last update is `projectUpdateDays` or more old. `lastUpdateAt` is the newest event or edit. */
export function isProjectUpdateOverdue(p: { status: string; lastUpdateAt: Date }, now: Date, s: Pick<SlaSettings, "projectUpdateDays">): boolean {
  if (!OPEN_PROJECT_STATES.includes(p.status)) return false;
  return now.getTime() - p.lastUpdateAt.getTime() >= s.projectUpdateDays * DAY_MS;
}

/** The cut-off time for a pending handover: sent before this and it is not acknowledged in time. */
export function ackCutoffFor(now: Date, s: Pick<SlaSettings, "ackHours">): Date {
  return new Date(now.getTime() - s.ackHours * 3_600_000);
}

/** "14 days", "1 day", "24 hours", "1 hour", and minutes for a test setup that stored a fraction. */
export function formatLimit(n: number, unit: "hours" | "days"): string {
  if (n < 1) {
    const mins = Math.max(1, Math.round(n * (unit === "days" ? 1440 : 60)));
    return `${mins} minute${mins === 1 ? "" : "s"}`;
  }
  const v = Number.isInteger(n) ? String(n) : n.toFixed(1);
  return `${v} ${n === 1 ? unit.slice(0, -1) : unit}`;
}
