import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  conversionBySource, firstStarts, formatSpan, medianOf, sourceLabel, stalledByStage, stalledCutoff, type ProjectStart,
} from "../lib/pipeline-insights";
import { isStalled } from "../lib/sla";
import { can } from "../lib/permissions";

const read = (p: string) => readFileSync(p, "utf8");
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const DAY = 86_400_000;
const start = (leadId: string, source: string, deal: string, project: string): ProjectStart => ({ leadId, source, dealCreatedAt: D(deal), projectCreatedAt: D(project) });

// ---- stalled -----------------------------------------------------------------------------------

test("the cut-off is the same rule as isStalled, including the exact boundary", () => {
  const now = D("2026-11-30");
  const limit = 14;
  const cutoff = stalledCutoff(now, limit);
  for (const offsetMs of [-1, 0, 1]) {
    const lastActivityAt = new Date(cutoff.getTime() + offsetMs);
    // the query is `lastActivityAt <= cutoff`
    assert.equal(lastActivityAt.getTime() <= cutoff.getTime(), isStalled({ stage: "NEW", lastActivityAt }, now, { dealStageDays: limit }), `offset ${offsetMs}`);
  }
  assert.equal(now.getTime() - cutoff.getTime(), limit * DAY);
});

test("stalled rows cover the open stages in order, zero-filled, and ignore the rest", () => {
  const r = stalledByStage([
    { stage: "QUALIFIED", count: 2 }, { stage: "NEW", count: 1 }, { stage: "NEW", count: 3 },
    { stage: "ON_HOLD", count: 9 }, { stage: "WON", count: 9 }, { stage: "BOGUS", count: 9 },
  ]);
  assert.deepEqual(r.rows.map((x) => x.stage), ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"]);
  assert.deepEqual(r.rows.map((x) => x.count), [4, 0, 0, 2, 0, 0, 0]);
  assert.equal(r.total, 6);
  assert.equal(stalledByStage([]).total, 0);
});

// ---- time to project ----------------------------------------------------------------------------

test("median handles none, one, odd, even, and ignores non-finite values", () => {
  assert.equal(medianOf([]), null);
  assert.equal(medianOf([NaN]), null);
  assert.equal(medianOf([5]), 5);
  assert.equal(medianOf([9, 1, 5]), 5);
  assert.equal(medianOf([1, 2, 3, 10]), 2.5);
  assert.equal(medianOf([1, NaN, 3]), 2);
});

test("only the first project of a deal counts, and a project dated before its deal is left out", () => {
  const f = firstStarts([
    start("a", "Website", "2026-11-01", "2026-11-11"), // later project for the same deal
    start("a", "Website", "2026-11-01", "2026-11-05"), // first
    start("b", "Referral", "2026-11-10", "2026-11-01"), // before its deal: data error
    start("c", "Event", "2026-11-01", "2026-11-01"), // same moment: zero, allowed
  ]);
  assert.deepEqual(f.map((x) => [x.leadId, x.ms / DAY]).sort(), [["a", 4], ["c", 0]]);
});

test("spans read as hours below a day and days after", () => {
  assert.equal(formatSpan(0), "under 1 hour");
  assert.equal(formatSpan(59 * 60_000), "under 1 hour");
  assert.equal(formatSpan(3_600_000), "1 hour");
  assert.equal(formatSpan(5 * 3_600_000), "5 hours");
  assert.equal(formatSpan(23.6 * 3_600_000), "1 day", "rounds up to a day, never '24 hours'");
  assert.equal(formatSpan(DAY), "1 day");
  assert.equal(formatSpan(2.54 * DAY), "2.5 days");
  assert.equal(formatSpan(9.96 * DAY), "10 days");
  assert.equal(formatSpan(30.4 * DAY), "30 days");
  assert.equal(formatSpan(-1), "");
  assert.equal(formatSpan(NaN), "");
});

// ---- conversion by source -------------------------------------------------------------------------

test("nothing in, nothing shown: no rows, no invented numbers", () => {
  const r = conversionBySource([], []);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.overall, { deals: 0, won: 0, lost: 0, winRate: null, projects: 0, medianToProjectMs: null });
});

test("a source row counts every stage once and the win rate is won over won plus lost", () => {
  const r = conversionBySource([
    { source: "Website", stage: "NEW", count: 4 }, { source: "Website", stage: "CONTACTED", count: 1 },
    { source: "Website", stage: "ON_HOLD", count: 2 }, { source: "Website", stage: "CANCELLED", count: 1 },
    { source: "Website", stage: "WON", count: 1 }, { source: "Website", stage: "DELIVERY", count: 1 }, { source: "Website", stage: "COMPLETED", count: 1 },
    { source: "Website", stage: "LOST", count: 1 },
  ], []);
  const w = r.rows[0];
  assert.equal(w.source, "Website");
  assert.deepEqual([w.deals, w.open, w.paused, w.won, w.lost, w.winRate], [12, 5, 3, 3, 1, 75]);
  assert.equal(w.deals, w.open + w.paused + w.won + w.lost, "columns add up to the total");
});

test("win rate stays null until something closes, even with many open deals", () => {
  const r = conversionBySource([{ source: "Referral", stage: "NEW", count: 10 }, { source: "Referral", stage: "CANCELLED", count: 2 }], []);
  assert.equal(r.rows[0].winRate, null);
  assert.equal(r.overall.winRate, null);
});

test("rows follow the source list order, only sources with deals appear, and an unknown source is shown as Other", () => {
  const r = conversionBySource([
    { source: "Event", stage: "NEW", count: 1 }, { source: "Website", stage: "NEW", count: 1 },
    { source: "Some old value", stage: "WON", count: 2 }, { source: "Other", stage: "LOST", count: 1 },
    { source: "Referral", stage: "NEW", count: 0 }, { source: "Social media", stage: "NOT_A_STAGE", count: 5 },
  ], []);
  assert.deepEqual(r.rows.map((x) => x.source), ["Website", "Event", "Other"]);
  const other = r.rows[2];
  assert.deepEqual([other.deals, other.won, other.lost], [3, 2, 1]);
  assert.equal(sourceLabel("Website"), "Website");
  assert.equal(sourceLabel("toString"), "Other");
});

test("time to project is a median per source, and the overall figure is the median of all deals, not of the medians", () => {
  const groups = [{ source: "Website", stage: "WON", count: 3 }, { source: "Referral", stage: "WON", count: 1 }];
  const starts = [
    start("w1", "Website", "2026-11-01", "2026-11-02"), // 1 day
    start("w2", "Website", "2026-11-01", "2026-11-04"), // 3 days
    start("w3", "Website", "2026-11-01", "2026-11-11"), // 10 days
    start("r1", "Referral", "2026-11-01", "2026-11-21"), // 20 days
  ];
  const r = conversionBySource(groups, starts);
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.equal(by.Website.projects, 3);
  assert.equal(by.Website.medianToProjectMs, 3 * DAY);
  assert.equal(by.Referral.medianToProjectMs, 20 * DAY);
  assert.equal(r.overall.projects, 4);
  assert.equal(r.overall.medianToProjectMs, 6.5 * DAY, "median of 1, 3, 10, 20 (an average of the two medians would give 11.5)");
});

test("a source with deals but no project shows no time, not zero; a project with no matching deal row makes no row", () => {
  const r = conversionBySource([{ source: "Website", stage: "NEW", count: 2 }], [start("x", "Event", "2026-11-01", "2026-11-03")]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].projects, 0);
  assert.equal(r.rows[0].medianToProjectMs, null);
  assert.equal(r.overall.projects, 0, "an orphan project does not leak into the overall figure");
  assert.equal(r.overall.medianToProjectMs, null);
});

// ---- access and privacy (source guards) -------------------------------------------------------------

test("the management view is for the Sales head and the Management head only; no new right was added", () => {
  const v = (slug: string, type: string, systemRole = "MEMBER") => ({ id: "u", systemRole, memberships: [{ departmentId: slug, type, department: { slug } }] });
  assert.equal(can(v("sales-and-marketing", "HEAD"), "sales.pipeline.read"), true);
  assert.equal(can(v("management", "HEAD"), "sales.pipeline.read"), true);
  assert.equal(can(v("sales-and-marketing", "MEMBER"), "sales.pipeline.read"), false);
  assert.equal(can(v("technology", "HEAD", "ADMIN"), "sales.pipeline.read"), false);
  assert.equal(can({ id: "u", systemRole: "ADMIN", memberships: [] }, "sales.pipeline.read"), false);
  const page = read("app/pipeline/page.tsx");
  assert.ok(page.indexOf("requireUser()") < page.indexOf('can(user, "sales.pipeline.read")') && page.indexOf('can(user, "sales.pipeline.read")') < page.indexOf("loadPipelineInsights("), "check before any query");
});

test("the insight queries select no identifying field and the page links to no individual deal", () => {
  const server = read("lib/pipeline-insights-server.ts").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const f of ["organizationName", "contactName", "contactEmail", "contactPhone", "ownerId", "createdById", "lostReason", "closeReason", "title", "name", "owner:", "interactions", "notes"]) {
    assert.ok(!new RegExp(`\\b${f}`).test(server), `${f} must not be read for the management view`);
  }
  const pure = read("lib/pipeline-insights.ts");
  assert.ok(!/organizationName|contactName|ownerId/.test(pure.replace(/\/\*[\s\S]*?\*\//g, "")));
  const page = read("app/pipeline/page.tsx");
  assert.ok(!page.includes("/deals/") && !/href=\{?[`"']\/leads\/\$?\{?/.test(page), "no per-deal link");
});

test("the stalled query uses the same limit the rest of the app uses and the closed-form cut-off", () => {
  const server = read("lib/pipeline-insights-server.ts");
  assert.ok(server.includes("stalledCutoff(now, dealStageDays)") && server.includes("lastActivityAt: { lte: cutoff }") && server.includes("stage: { in: OPEN_STAGES }"));
  const page = read("app/pipeline/page.tsx");
  assert.ok(page.includes("dealStageDays } = (await loadSla()).values") && page.includes("loadPipelineInsights(new Date(), dealStageDays)"));
});

test("every empty state says there is no data yet", () => {
  const page = read("app/pipeline/page.tsx");
  assert.ok(page.includes("No data yet. Deals appear here as they are created.") && page.includes("No deal has reached a project") && page.includes("No open deals yet."));
  assert.ok(page.includes('r.winRate === null ? "No data yet"') && page.includes('r.medianToProjectMs === null ? "No data yet"'));
});
