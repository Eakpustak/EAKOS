import { LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES, STAGE_LABEL, WON_STAGES } from "./lead-stages";
import { winRatePercent } from "./pipeline";

/**
 * V3 slice 5.3: the numbers behind the management view (stalled deals, conversion by source, enquiry-to-project time).
 * Pure: no DB, no session, `now` is always passed in. The page that shows them is the Pipeline summary, so the same rule holds:
 * COUNTS AND DURATIONS ONLY. Nothing here carries an organisation, a contact, an owner, a title or a reason, and the inputs
 * (`StageGroup`, `SourceGroup`, `ProjectStart`) have no field that could. A figure that cannot be worked out is `null`, never 0.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// ---- Stalled deals ----------------------------------------------------------------------------

/**
 * Open deals whose `lastActivityAt` is at or before this time are stalled. It is the same rule as `isStalled` in `sla.ts`
 * (elapsed >= limit, so a deal exactly `dealStageDays` quiet IS stalled); a test pins the two together at the boundary.
 */
export function stalledCutoff(now: Date, dealStageDays: number): Date {
  return new Date(now.getTime() - dealStageDays * DAY_MS);
}

export type StageGroup = { stage: string; count: number };
export type StalledRow = { stage: string; label: string; count: number };

/** One row per open stage, in pipeline order, zero-filled. Counts for any other stage are ignored (a held deal is never stalled). */
export function stalledByStage(groups: StageGroup[]): { rows: StalledRow[]; total: number } {
  const rows = OPEN_STAGES.map((stage) => ({
    stage,
    label: STAGE_LABEL[stage] ?? stage,
    count: groups.filter((g) => g.stage === stage).reduce((n, g) => n + g.count, 0),
  }));
  return { rows, total: rows.reduce((n, r) => n + r.count, 0) };
}

// ---- Time from enquiry to project -------------------------------------------------------------

export type ProjectStart = { leadId: string; source: string; dealCreatedAt: Date; projectCreatedAt: Date };

export function medianOf(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * One start per deal: when a deal has several projects only the FIRST counts, because "how long until work began" is about the
 * first. A project dated before its deal is a data error and is left out rather than turned into a zero or a negative time.
 */
export function firstStarts(starts: ProjectStart[]): { leadId: string; source: string; ms: number }[] {
  const first = new Map<string, ProjectStart>();
  for (const s of starts) {
    const t = s.projectCreatedAt.getTime() - s.dealCreatedAt.getTime();
    if (!Number.isFinite(t) || t < 0) continue;
    const seen = first.get(s.leadId);
    if (!seen || s.projectCreatedAt.getTime() < seen.projectCreatedAt.getTime()) first.set(s.leadId, s);
  }
  return [...first.values()].map((s) => ({ leadId: s.leadId, source: s.source, ms: s.projectCreatedAt.getTime() - s.dealCreatedAt.getTime() }));
}

/** "under 1 hour", "5 hours", "1 day", "2.5 days", "30 days". Whole hours below a day, one decimal below ten days, whole days after. */
export function formatSpan(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < HOUR_MS) return "under 1 hour";
  if (ms < DAY_MS) {
    const h = Math.round(ms / HOUR_MS);
    return h >= 24 ? "1 day" : `${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const d = ms / DAY_MS;
  const shown = d < 10 ? Math.round(d * 10) / 10 : Math.round(d);
  return `${shown} ${shown === 1 ? "day" : "days"}`;
}

// ---- Conversion by source ---------------------------------------------------------------------

export type SourceGroup = { source: string; stage: string; count: number };
export type SourceRow = {
  source: string;
  deals: number;
  open: number;
  /** On hold or cancelled: neither open nor a closed outcome. */
  paused: number;
  won: number;
  lost: number;
  /** Whole percent of won among won + lost; null until one deal has closed. */
  winRate: number | null;
  /** Deals of this source that have reached a project, and the median time from the deal's creation to its first project. */
  projects: number;
  medianToProjectMs: number | null;
};

/** A value outside the known list (an old record) is shown as "Other", so nothing is dropped from the totals. */
export function sourceLabel(source: string): string {
  return (LEAD_SOURCES as readonly string[]).includes(source) ? source : "Other";
}

/**
 * One row per source that has at least one deal, in the order of `LEAD_SOURCES`. Won includes delivery and completed (V3 D10).
 * `overall` is the median over every deal that reached a project, not an average of the per-source medians.
 */
export function conversionBySource(
  groups: SourceGroup[],
  starts: ProjectStart[],
): { rows: SourceRow[]; overall: { deals: number; won: number; lost: number; winRate: number | null; projects: number; medianToProjectMs: number | null } } {
  const known = (stage: string) => (LEAD_STAGES as readonly string[]).includes(stage);
  const byLabel = new Map<string, SourceRow>();
  const row = (label: string): SourceRow => {
    let r = byLabel.get(label);
    if (!r) { r = { source: label, deals: 0, open: 0, paused: 0, won: 0, lost: 0, winRate: null, projects: 0, medianToProjectMs: null }; byLabel.set(label, r); }
    return r;
  };
  for (const g of groups) {
    if (!known(g.stage) || g.count <= 0) continue;
    const r = row(sourceLabel(g.source));
    r.deals += g.count;
    if ((OPEN_STAGES as string[]).includes(g.stage)) r.open += g.count;
    else if ((WON_STAGES as string[]).includes(g.stage)) r.won += g.count;
    else if (g.stage === "LOST") r.lost += g.count;
    else r.paused += g.count; // ON_HOLD, CANCELLED
  }
  const firsts = firstStarts(starts);
  const msBy = new Map<string, number[]>();
  for (const f of firsts) {
    const label = sourceLabel(f.source);
    msBy.set(label, [...(msBy.get(label) ?? []), f.ms]);
  }
  for (const [label, list] of msBy) {
    const r = byLabel.get(label);
    if (!r) continue; // a project whose deal is not in the counts: do not invent a row for it
    r.projects = list.length;
    r.medianToProjectMs = medianOf(list);
  }
  const order = [...LEAD_SOURCES as readonly string[]];
  const rows = [...byLabel.values()].filter((r) => r.deals > 0).map((r) => ({ ...r, winRate: winRatePercent(r.won, r.lost) }))
    .sort((a, b) => (order.indexOf(a.source) === -1 ? 99 : order.indexOf(a.source)) - (order.indexOf(b.source) === -1 ? 99 : order.indexOf(b.source)));
  const counted = new Set(rows.map((r) => r.source));
  const overallMs = firsts.filter((f) => counted.has(sourceLabel(f.source))).map((f) => f.ms);
  const won = rows.reduce((n, r) => n + r.won, 0);
  const lost = rows.reduce((n, r) => n + r.lost, 0);
  return {
    rows,
    overall: { deals: rows.reduce((n, r) => n + r.deals, 0), won, lost, winRate: winRatePercent(won, lost), projects: overallMs.length, medianToProjectMs: medianOf(overallMs) },
  };
}
