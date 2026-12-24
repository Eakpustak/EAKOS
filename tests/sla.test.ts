import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  SLA_DEFAULTS, SLA_FIELDS, SLA_KEYS, ackCutoffFor, fieldsOf, formatLimit, isProjectUpdateOverdue, isStalled, parseSlaForm, resolveSla,
} from "../lib/sla";
import { stalledDeals, STALLED_AFTER_DAYS } from "../lib/home";
import { can } from "../lib/permissions";
import { navGroups, type NavCounts } from "../lib/nav";

const read = (p: string) => readFileSync(p, "utf8");
const NOW = new Date("2026-11-11T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const DAY = 86_400_000;

test("defaults are 24 hours, 14 days and 7 days, and 14 still matches the old Home stand-in", () => {
  assert.deepEqual(SLA_DEFAULTS, { ackHours: 24, dealStageDays: 14, projectUpdateDays: 7 });
  assert.equal(STALLED_AFTER_DAYS, 14);
  assert.deepEqual(resolveSla([]).source, { ackHours: "default", dealStageDays: "default", projectUpdateDays: "default" });
});

test("precedence: a saved value beats the environment, the environment beats the default (acknowledgement only)", () => {
  assert.equal(resolveSla([], "48").values.ackHours, 48);
  assert.equal(resolveSla([], "48").source.ackHours, "env");
  const saved = resolveSla([{ key: SLA_FIELDS.ackHours.key, value: "6" }], "48");
  assert.equal(saved.values.ackHours, 6);
  assert.equal(saved.source.ackHours, "saved");
  assert.equal(resolveSla([{ key: SLA_FIELDS.dealStageDays.key, value: "30" }], "48").values.dealStageDays, 30);
});

test("a bad saved or environment value is ignored, never trusted", () => {
  for (const bad of ["", " ", "0", "-5", "abc", "NaN", "Infinity", "721"]) {
    const r = resolveSla([{ key: SLA_FIELDS.ackHours.key, value: bad }], undefined);
    assert.equal(r.values.ackHours, 24, `saved ${JSON.stringify(bad)}`);
    assert.equal(r.source.ackHours, "default");
  }
  assert.equal(resolveSla([], "0").values.ackHours, 24);
  assert.equal(resolveSla([], "junk").values.ackHours, 24);
  assert.equal(resolveSla([{ key: "something.else", value: "1" }]).values.dealStageDays, 14, "unknown keys are ignored");
});

test("a test setup may store a fraction (a few minutes) directly; the form never allows it", () => {
  const r = resolveSla([{ key: SLA_FIELDS.ackHours.key, value: "0.05" }]);
  assert.equal(r.values.ackHours, 0.05);
  assert.equal(parseSlaForm("delivery", { ackHours: "0.05", projectUpdateDays: "7" }).ok, false);
});

test("the form: each group reads only its own fields and takes whole numbers inside the bounds", () => {
  assert.deepEqual(fieldsOf("deals"), ["dealStageDays"]);
  assert.deepEqual(fieldsOf("delivery").sort(), ["ackHours", "projectUpdateDays"]);
  const d = parseSlaForm("deals", { dealStageDays: "30", ackHours: "garbage", projectUpdateDays: "garbage" });
  assert.deepEqual(d, { ok: true, values: { dealStageDays: 30 } }, "a posted delivery value is ignored by the deals form");
  const v = parseSlaForm("delivery", { ackHours: "12", projectUpdateDays: "10", dealStageDays: "1" });
  assert.deepEqual(v, { ok: true, values: { ackHours: 12, projectUpdateDays: 10 } });
  for (const bad of ["", "0", "-3", "1.5", "abc", "366", "12345", "1e2", " ", "٣"]) assert.equal(parseSlaForm("deals", { dealStageDays: bad }).ok, false, JSON.stringify(bad));
  assert.equal(parseSlaForm("deals", { dealStageDays: "1" }).ok, true);
  assert.equal(parseSlaForm("deals", { dealStageDays: "365" }).ok, true);
  assert.equal(parseSlaForm("delivery", { ackHours: "720", projectUpdateDays: "365" }).ok, true);
  assert.equal(parseSlaForm("delivery", { ackHours: "721", projectUpdateDays: "7" }).ok, false);
  const missing = parseSlaForm("delivery", { ackHours: "12" });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.field, "projectUpdateDays");
});

test("isStalled: exactly at the limit is stalled, one millisecond short is not; the setting decides", () => {
  const s = { dealStageDays: 14 };
  assert.equal(isStalled({ stage: "CONTACTED", lastActivityAt: ago(14 * DAY) }, NOW, s), true);
  assert.equal(isStalled({ stage: "CONTACTED", lastActivityAt: ago(14 * DAY - 1) }, NOW, s), false);
  assert.equal(isStalled({ stage: "CONTACTED", lastActivityAt: ago(5 * DAY) }, NOW, { dealStageDays: 3 }), true);
  assert.equal(isStalled({ stage: "CONTACTED", lastActivityAt: ago(5 * DAY) }, NOW, { dealStageDays: 30 }), false);
  assert.equal(isStalled({ stage: "NEW", lastActivityAt: ago(60_000) }, NOW, { dealStageDays: 0.0005 }), true, "a minutes-scale test setup works");
});

test("isStalled: only the four open stages can stall", () => {
  const old = ago(400 * DAY);
  for (const stage of ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"]) assert.equal(isStalled({ stage, lastActivityAt: old }, NOW, { dealStageDays: 14 }), true, stage);
  for (const stage of ["ON_HOLD", "WON", "DELIVERY", "COMPLETED", "LOST", "CANCELLED"]) assert.equal(isStalled({ stage, lastActivityAt: old }, NOW, { dealStageDays: 14 }), false, stage);
});

test("Home's stalled list follows the configured days", () => {
  const rows = [
    { id: "a", organizationName: "A", stage: "NEW", lastActivityAt: ago(20 * DAY) },
    { id: "b", organizationName: "B", stage: "NEW", lastActivityAt: ago(8 * DAY) },
    { id: "c", organizationName: "C", stage: "WON", lastActivityAt: ago(90 * DAY) },
  ];
  assert.deepEqual(stalledDeals(rows, NOW).map((r) => r.id), ["a"], "default 14 days");
  assert.deepEqual(stalledDeals(rows, NOW, 7).map((r) => r.id), ["a", "b"]);
  assert.deepEqual(stalledDeals(rows, NOW, 30).map((r) => r.id), []);
  assert.equal(stalledDeals(rows, NOW, 7)[0].idleDays, 20);
});

test("isProjectUpdateOverdue: Planning and Active only, at the limit", () => {
  const s = { projectUpdateDays: 7 };
  assert.equal(isProjectUpdateOverdue({ status: "ACTIVE", lastUpdateAt: ago(7 * DAY) }, NOW, s), true);
  assert.equal(isProjectUpdateOverdue({ status: "PLANNING", lastUpdateAt: ago(7 * DAY - 1) }, NOW, s), false);
  for (const status of ["ON_HOLD", "COMPLETED", "MAINTENANCE", "CANCELLED"]) assert.equal(isProjectUpdateOverdue({ status, lastUpdateAt: ago(99 * DAY) }, NOW, s), false, status);
});

test("ackCutoffFor and formatLimit", () => {
  assert.equal(ackCutoffFor(NOW, { ackHours: 24 }).toISOString(), "2026-11-10T12:00:00.000Z");
  assert.equal(ackCutoffFor(NOW, { ackHours: 0.5 }).toISOString(), "2026-11-11T11:30:00.000Z");
  assert.equal(formatLimit(24, "hours"), "24 hours");
  assert.equal(formatLimit(1, "hours"), "1 hour");
  assert.equal(formatLimit(1, "days"), "1 day");
  assert.equal(formatLimit(14, "days"), "14 days");
  assert.equal(formatLimit(0.05, "hours"), "3 minutes");
});

// ---- who may change what ---------------------------------------------------------------------------------------------
const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const u = (systemRole: string, ...ms: ReturnType<typeof m>[]) => ({ id: "u", systemRole, memberships: ms });
const SALES = "sales-and-marketing", TECH = "technology", FIN = "finance-and-administration", MGMT = "management";

test("rights: the Sales head sets the deal limit, the Technology head the delivery limits, nobody else, and the Administrator role alone neither", () => {
  const salesHead = u("MEMBER", m(SALES, "HEAD")), techHead = u("MEMBER", m(TECH, "HEAD"));
  assert.equal(can(salesHead, "sales.sla.manage"), true);
  assert.equal(can(salesHead, "tech.sla.manage"), false);
  assert.equal(can(techHead, "tech.sla.manage"), true);
  assert.equal(can(techHead, "sales.sla.manage"), false);
  for (const nobody of [u("MEMBER"), u("MEMBER", m(SALES, "MEMBER")), u("MEMBER", m(TECH, "MEMBER")), u("MEMBER", m(FIN, "HEAD")), u("MEMBER", m(MGMT, "HEAD")), u("ADMIN")]) {
    assert.equal(can(nobody, "sales.sla.manage"), false);
    assert.equal(can(nobody, "tech.sla.manage"), false);
  }
});

const none: NavCounts = { unread: 0, awaitingHandovers: 0, openCaseItems: 0, assignedService: 0, renewalsAttention: 0, openIncidents: 0, pulseReview: 0, ownDocs: 0, ownSalary: 0, meetingsNeedOutcome: 0 };
const hasLink = (v: ReturnType<typeof u>) => navGroups(v, true, none).flatMap((g) => g.items).some((i) => i.href === "/time-limits");

test("the sidebar shows Time limits to the two heads and to nobody else", () => {
  assert.equal(hasLink(u("MEMBER", m(SALES, "HEAD"))), true);
  assert.equal(hasLink(u("MEMBER", m(TECH, "HEAD"))), true);
  assert.equal(hasLink(u("MEMBER", m(SALES, "MEMBER"))), false);
  assert.equal(hasLink(u("MEMBER")), false);
  assert.equal(hasLink(u("ADMIN")), false);
});

// ---- the server code uses the rights, validation, audit and the saved values ------------------------------------------
test("actions: each group checks its own right, denies with an audit event, validates server-side and audits the change", () => {
  const a = read("app/time-limits/actions.ts");
  assert.ok(a.includes('save("deals", "sales.sla.manage"') && a.includes('save("delivery", "tech.sla.manage"'));
  assert.ok(a.includes("can(user, permission)") && a.includes('outcome: "denied"'));
  assert.ok(a.includes("parseSlaForm(group, raw)") && a.includes("fieldsOf(group)"), "only this group's fields are read from the form");
  assert.ok(a.includes("db.$transaction") && a.includes('action: "sla.update"') && a.includes("metadata: { from, to }"));
  assert.doesNotMatch(a, /systemRole|ADMIN/, "the Administrator role is never consulted");
});

test("the page sends anyone without either right home and never shows a section the viewer cannot save", () => {
  const p = read("app/time-limits/page.tsx");
  assert.ok(p.includes("if (!deals && !delivery) redirect(\"/\")"));
  assert.ok(p.includes("{deals && <Section") && p.includes("{delivery && <Section"));
});

test("no page or loader still reads the acknowledgement window from the environment alone, and none hard-codes 14 days", () => {
  for (const f of ["app/pipeline/page.tsx", "app/handovers/page.tsx", "app/handovers/[id]/page.tsx", "lib/home-server.ts", "lib/my-work-server.ts", "lib/home-ui.tsx", "lib/handover-ui.tsx"]) {
    const s = read(f);
    assert.doesNotMatch(s, /ackWindowHours\(\)/, `${f} reads the environment only`);
    assert.doesNotMatch(s, /ackCutoff\(\)|ackCutoff\(now\)/, `${f} uses the default cut-off`);
    assert.doesNotMatch(s, /No activity for 14 days/, `${f} hard-codes 14 days`);
  }
  assert.ok(read("lib/home-server.ts").includes("stalledDeals(idle, now, values.dealStageDays)"));
  assert.ok(read("lib/sla-server.ts").includes("process.env.HANDOVER_ACK_HOURS") && read("lib/sla-server.ts").includes("SLA_KEYS"));
});

test("the setting keys are namespaced and unique", () => {
  assert.equal(new Set(SLA_KEYS).size, SLA_KEYS.length);
  for (const k of SLA_KEYS) assert.match(k, /^sla\.[a-zA-Z]+$/);
});

test("the page lives outside /admin (which is Administrator-only) and the audit log has a label for its events", () => {
  
  assert.ok(existsSync("app/time-limits/page.tsx") && existsSync("app/time-limits/actions.ts"));
  assert.ok(!existsSync("app/admin/sla"), "a head would be refused by the admin guard");
  assert.ok(read("lib/audit-log.ts").includes('sla: "Time limits"'));
});
