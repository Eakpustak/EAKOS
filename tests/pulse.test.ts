import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canEditPulse, canWritePulse, categoryEmoji, decidePulseAction, groupFeed, isLive, livePulseWhere, manageablePulseWhere, relativeDay,
  safeHttpUrl, suggestProjectCompleted, suggestProjectProgress, suggestProjectStarted, validatePulse, zonedInstant,
} from "../lib/pulse";

const admin = { id: "a", systemRole: "ADMIN" };
const contributor = { id: "c", systemRole: "USER" };
const other = { id: "o", systemRole: "USER" };
const row = (status: string, authorId = "c", publishAt: Date | null = null) => ({ status, authorId, publishAt });
const NOW = new Date("2026-11-10T10:00:00Z");

test("everyone sees published updates; scheduled ones only once their time has come; drafts and reviews never", () => {
  assert.equal(isLive(row("PUBLISHED"), NOW), true);
  assert.equal(isLive(row("SCHEDULED", "c", new Date("2026-11-10T09:00:00Z")), NOW), true);
  assert.equal(isLive(row("SCHEDULED", "c", new Date("2026-11-10T11:00:00Z")), NOW), false);
  for (const s of ["DRAFT", "IN_REVIEW", "ARCHIVED"]) assert.equal(isLive(row(s), NOW), false, s);
  assert.deepEqual(livePulseWhere(NOW), { OR: [{ status: "PUBLISHED" }, { status: "SCHEDULED", publishAt: { lte: NOW } }] });
});

test("only the Administrator and named contributors can write; a contributor edits only their own draft", () => {
  assert.equal(canWritePulse(admin, false), true);
  assert.equal(canWritePulse(contributor, true), true);
  assert.equal(canWritePulse(other, false), false);
  assert.equal(canEditPulse(contributor, true, row("DRAFT")), true);
  assert.equal(canEditPulse(contributor, true, row("IN_REVIEW")), false, "once sent for review it is the Administrator's");
  assert.equal(canEditPulse(contributor, true, row("PUBLISHED")), false);
  assert.equal(canEditPulse(contributor, true, row("DRAFT", "someone-else")), false);
  assert.equal(canEditPulse(other, false, row("DRAFT", "o")), false, "a non-contributor cannot edit even their own old row");
  assert.equal(canEditPulse(admin, false, row("PUBLISHED", "x")), true);
});

test("a contributor can never publish, schedule or archive; the Administrator can", () => {
  for (const a of ["publish", "schedule", "archive", "unpublish", "restore"]) {
    assert.equal(decidePulseAction(contributor, true, row("DRAFT"), a, new Date("2027-01-01")).ok, false, a);
  }
  assert.deepEqual(decidePulseAction(contributor, true, row("DRAFT"), "submit"), { ok: true, to: "IN_REVIEW" });
  assert.deepEqual(decidePulseAction(contributor, true, row("IN_REVIEW"), "withdraw"), { ok: true, to: "DRAFT" });
  assert.equal(decidePulseAction(contributor, true, row("DRAFT", "x"), "submit").ok, false, "not their draft");
  assert.deepEqual(decidePulseAction(admin, false, row("IN_REVIEW"), "publish"), { ok: true, to: "PUBLISHED" });
  assert.deepEqual(decidePulseAction(admin, false, row("PUBLISHED"), "archive"), { ok: true, to: "ARCHIVED" });
  assert.deepEqual(decidePulseAction(admin, false, row("ARCHIVED"), "restore"), { ok: true, to: "DRAFT" });
  assert.equal(decidePulseAction(admin, false, row("ARCHIVED"), "publish").ok, false, "restore first");
  assert.equal(decidePulseAction(admin, false, row("DRAFT"), "toString").ok, false);
});

test("scheduling needs a future time", () => {
  assert.equal(decidePulseAction(admin, false, row("DRAFT"), "schedule", null, NOW).ok, false);
  assert.equal(decidePulseAction(admin, false, row("DRAFT"), "schedule", new Date("2026-11-10T09:00:00Z"), NOW).ok, false);
  assert.deepEqual(decidePulseAction(admin, false, row("DRAFT"), "schedule", new Date("2026-11-11T09:00:00Z"), NOW), { ok: true, to: "SCHEDULED" });
});

test("the workspace list is everything for the Administrator, own rows for a contributor, nothing for anyone else", () => {
  assert.deepEqual(manageablePulseWhere(admin, false), {});
  assert.deepEqual(manageablePulseWhere(contributor, true), { authorId: "c" });
  assert.deepEqual(manageablePulseWhere(other, false), { id: { in: [] } });
});

const good = { title: "Project Aurora reached 75%", summary: "Final testing begins.", category: "MILESTONE", eventAt: "2026-11-10", eventTime: "11:00 AM", linkUrl: "", linkLabel: "", projectId: "", clientId: "", departmentId: "" };

test("validation: required fields, lengths, categories and dates", () => {
  assert.equal(validatePulse(good).ok, true);
  assert.equal(validatePulse({ ...good, title: " a " }).ok, false);
  assert.equal(validatePulse({ ...good, title: "x".repeat(141) }).ok, false);
  assert.equal(validatePulse({ ...good, summary: "  " }).ok, false);
  assert.equal(validatePulse({ ...good, summary: "x".repeat(1001) }).ok, false);
  assert.equal(validatePulse({ ...good, category: "NOPE" }).ok, false);
  assert.equal(validatePulse({ ...good, eventAt: "2026-02-31" }).ok, false);
  assert.equal(validatePulse({ ...good, eventAt: "tomorrow" }).ok, false);
  const ok = validatePulse({ ...good, linkUrl: "https://example.com/a", linkLabel: "Read" });
  assert.equal(ok.ok && ok.value.linkLabel, "Read");
  const noLink = validatePulse({ ...good, linkLabel: "orphan label" });
  assert.equal(noLink.ok && noLink.value.linkLabel, null, "a label without a link is dropped");
});

test("links must be plain http(s): no javascript:, no credentials, no spaces", () => {
  assert.ok(safeHttpUrl("https://example.com/path?q=1"));
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x.com", "https://user:pw@x.com", "https://x.com/a b", "example.com", ""]) assert.equal(safeHttpUrl(bad), null, bad);
  assert.equal(validatePulse({ ...good, linkUrl: "javascript:alert(1)" }).ok, false);
});

test("the feed groups by day: coming up, today, yesterday, this week, earlier", () => {
  const rows = ["2026-11-12", "2026-11-10", "2026-11-09", "2026-11-06", "2026-10-01", "2026-11-11"].map((eventDay) => ({ eventDay }));
  const groups = groupFeed(rows, "2026-11-10");
  assert.deepEqual(groups.map((g) => g.group), ["upcoming", "today", "yesterday", "week", "earlier"]);
  assert.deepEqual(groups[0].rows.map((r) => r.eventDay), ["2026-11-11", "2026-11-12"], "upcoming: soonest first");
  assert.equal(relativeDay("2026-11-11", "2026-11-10", () => "x"), "Tomorrow");
  assert.equal(relativeDay("2026-11-09", "2026-11-10", () => "x"), "Yesterday");
  assert.equal(relativeDay("2026-10-01", "2026-11-10", () => "1 Oct"), "1 Oct");
  assert.equal(categoryEmoji("MEETING"), "📅");
  assert.equal(categoryEmoji("toString"), "📢");
});

test("project suggestions carry business-level text only, once per milestone", () => {
  const p = { id: "p1", name: "Aurora", departmentName: "Engineering" };
  assert.equal(suggestProjectStarted(p).sourceKey, "project:p1:started");
  assert.equal(suggestProjectProgress(p, 50)?.sourceKey, "project:p1:progress:50");
  assert.equal(suggestProjectProgress(p, 100), null, "100% is announced as completed");
  assert.equal(suggestProjectProgress(p, 40), null);
  assert.equal(suggestProjectCompleted(p).sourceKey, "project:p1:completed");
  for (const s of [suggestProjectStarted(p), suggestProjectProgress(p, 75)!, suggestProjectCompleted(p)]) {
    assert.match(s.title + s.summary, /Aurora/);
    assert.doesNotMatch(s.title + s.summary, /client|invoice|price|description/i);
  }
});

test("scheduling is read in the company timezone", () => {
  assert.equal(zonedInstant("2026-11-10", "09:00", "Asia/Kolkata")?.toISOString(), "2026-11-10T03:30:00.000Z");
  assert.equal(zonedInstant("2026-07-01", "09:00", "America/New_York")?.toISOString(), "2026-07-01T13:00:00.000Z");
  assert.equal(zonedInstant("2026-02-30", "09:00", "Asia/Kolkata"), null);
  assert.equal(zonedInstant("2026-11-10", "25:00", "Asia/Kolkata"), null);
});

test("migrations: Pulse is additive, lifecycle keeps completedAt through maintenance, GitHub and launcher tables are dropped", () => {
  const sql = (n: string) => readFileSync(`prisma/migrations/${n}/migration.sql`, "utf8");
  const pulse = sql("20261218000000_company_pulse");
  assert.doesNotMatch(pulse, /DROP (TABLE|COLUMN|TYPE)|DELETE FROM|ALTER TABLE "(Task|Project)"/i);
  assert.match(pulse, /"PulseUpdate_published_chk"/);
  assert.match(pulse, /"linkUrl" ~ '\^https\?:\/\//);
  const life = sql("20261217000001_project_lifecycle");
  assert.match(life, /'COMPLETED', 'MAINTENANCE'\) OR "completedAt" IS NOT NULL/);
  assert.match(life, /SET DEFAULT 'PLANNING'/);
  assert.match(sql("20261217000000_project_status_values"), /ADD VALUE IF NOT EXISTS 'MAINTENANCE'/);
  const gone = sql("20261216000000_remove_github_launcher");
  for (const t of ["GithubRepo", "LauncherApp", "LauncherGrant", "LauncherEvent"]) assert.match(gone, new RegExp(`DROP TABLE IF EXISTS "${t}"`));
});

test("a project is never left in a status the database check forbids", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  assert.match(schema, /enum ProjectStatus \{[^}]*PLANNING[^}]*MAINTENANCE[^}]*\}/s);
  assert.match(schema, /maintenance\s+Boolean\s+@default\(false\)/);
  assert.match(schema, /model ProjectEvent/);
});
