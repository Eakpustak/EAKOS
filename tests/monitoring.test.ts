import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canManageMonitoring, canViewMonitoring, extractToken, incidentTitle, parseKumaPayload, planEvent, safeUrl, tokenMatches, uptimePercent, validateManage,
} from "../lib/monitoring";
import { notificationPath } from "../lib/notification-link";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const user = (...ms: ReturnType<typeof m>[]) => ({ id: "u", memberships: ms }) as never;
const NOW = new Date("2026-11-09T12:00:00.000Z");
const body = (over: Record<string, unknown> = {}, hb: Record<string, unknown> = {}) => ({
  msg: "x", monitor: { id: 7, name: "Website", type: "http", url: "https://example.com/health?token=abc", ...over },
  heartbeat: { status: 0, time: "2026-11-09 11:59:00.000", msg: "timeout", ping: null, ...hb },
});

test("access: Technology reads, only its head manages, nobody else sees anything", () => {
  assert.ok(canViewMonitoring(user(m("technology"))));
  assert.ok(!canManageMonitoring(user(m("technology"))));
  assert.ok(canManageMonitoring(user(m("technology", "HEAD"))));
  assert.ok(!canViewMonitoring(user(m("finance", "HEAD"))));
});

test("token: constant-time match, short or missing secrets never match", () => {
  const s = "a".repeat(24);
  assert.ok(tokenMatches(s, s));
  assert.ok(!tokenMatches("b".repeat(24), s));
  assert.ok(!tokenMatches(null, s));
  assert.ok(!tokenMatches("short", "short"));
  assert.ok(!tokenMatches("x", undefined));
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  assert.equal(extractToken(h({ "x-webhook-token": " t1 " }), ""), "t1");
  assert.equal(extractToken(h({ authorization: "Bearer t2" }), ""), "t2");
  assert.equal(extractToken(h({}), "?token=t3"), "t3");
  assert.equal(extractToken(h({}), ""), null);
});

test("parse: down event, status codes, UTC time, URL stripped of query", () => {
  const r = parseKumaPayload(body(), NOW);
  assert.ok(r.ok && !r.test);
  if (r.ok && !r.test) {
    assert.equal(r.event.externalId, "7");
    assert.equal(r.event.status, "DOWN");
    assert.equal(r.event.at.toISOString(), "2026-11-09T11:59:00.000Z");
    assert.equal(r.event.url, "https://example.com/health");
    assert.equal(r.event.dedupeKey, "7:DOWN:2026-11-09T11:59:00.000Z");
  }
  for (const [c, s] of [[1, "UP"], [2, "PENDING"], [3, "MAINTENANCE"]] as const) {
    const x = parseKumaPayload(body({}, { status: c }), NOW);
    assert.ok(x.ok && !x.test && x.event.status === s);
  }
});

test("parse: test message, bad input, secrets and future time", () => {
  assert.deepEqual(parseKumaPayload({ msg: "Testing", heartbeat: null, monitor: null }), { ok: true, test: true });
  assert.ok(!parseKumaPayload("x").ok);
  assert.ok(!parseKumaPayload({ monitor: {}, heartbeat: { status: 0 } }).ok);
  assert.ok(!parseKumaPayload(body({}, { status: 9 })).ok);
  assert.ok(!parseKumaPayload(body({ id: "a/b" })).ok);
  const sec = parseKumaPayload(body({}, { msg: "failed for https://u:pw@host/x" }), NOW);
  assert.ok(sec.ok && !sec.test && sec.event.message?.startsWith("(message withheld"));
  const fut = parseKumaPayload(body({}, { time: "2030-01-01 00:00:00" }), NOW);
  assert.ok(fut.ok && !fut.test && fut.event.at.getTime() === NOW.getTime());
  const nm = parseKumaPayload(body({ name: "password: hunter22" }), NOW);
  assert.ok(nm.ok && !nm.test && nm.event.name === "Monitor 7");
  assert.equal(safeUrl("https://u:p@h.com/a?b=1#c"), "https://h.com/a");
  assert.equal(safeUrl(null, "db.internal", 5432), "db.internal:5432");
  assert.equal(safeUrl("javascript:alert(1)"), null);
});

test("plan: down opens an incident, up notes recovery, pending and stale events change nothing", () => {
  const base = { status: "UP" as const, lastEventAt: new Date("2026-11-09T10:00:00Z"), autoIncidents: true };
  const at = new Date("2026-11-09T11:00:00Z");
  assert.deepEqual(planEvent(base, { status: "DOWN", at }), { apply: true, newStatus: "DOWN", changed: true, openIncident: true, noteRecovery: false });
  assert.equal(planEvent({ ...base, autoIncidents: false }, { status: "DOWN", at }).openIncident, false);
  const down = { ...base, status: "DOWN" as const };
  assert.deepEqual(planEvent(down, { status: "UP", at }), { apply: true, newStatus: "UP", changed: true, openIncident: false, noteRecovery: true });
  assert.equal(planEvent(base, { status: "UP", at }).noteRecovery, false, "repeated UP is not a recovery");
  const pend = planEvent(base, { status: "PENDING", at });
  assert.ok(pend.apply && !pend.changed && pend.newStatus === "UP" && !pend.openIncident);
  const stale = planEvent(base, { status: "DOWN", at: new Date("2026-11-09T09:00:00Z") });
  assert.ok(!stale.apply && !stale.openIncident);
  assert.equal(planEvent(base, { status: "MAINTENANCE", at }).openIncident, false);
});

test("uptime: from state changes, floored, maintenance excluded, null without data", () => {
  const T = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
  const start = T(10);
  assert.equal(uptimePercent([], "UP", start, NOW), 100);
  assert.equal(uptimePercent([], "UNKNOWN", start, NOW), null);
  // down for 1 of 10 hours
  const tr = [{ at: T(5), from: "UP", to: "DOWN" }, { at: T(4), from: "DOWN", to: "UP" }];
  assert.equal(uptimePercent(tr, "UP", start, NOW), 90);
  // 1 second down in 10 hours must not read 100.00
  const tiny = [{ at: T(5), from: "UP", to: "DOWN" }, { at: new Date(T(5).getTime() + 1000), from: "DOWN", to: "UP" }];
  assert.ok((uptimePercent(tiny, "UP", start, NOW) ?? 100) < 100);
  // maintenance is left out of both sides
  const mt = [{ at: T(8), from: "UP", to: "MAINTENANCE" }, { at: T(4), from: "MAINTENANCE", to: "UP" }];
  assert.equal(uptimePercent(mt, "UP", start, NOW), 100);
  // first-ever event: before it nothing is known
  const first = [{ at: T(5), from: "UNKNOWN", to: "UP" }];
  assert.equal(uptimePercent(first, "UP", start, NOW), 100);
});

test("incident title fits the incident limit; manage form validates", () => {
  assert.ok(incidentTitle("x".repeat(200)).length <= 120);
  assert.ok(validateManage({ severity: "HIGH", auto: "yes", assetId: "", projectId: "", departmentId: "" }).ok);
  assert.ok(!validateManage({ severity: "NOPE", auto: "yes", assetId: "", projectId: "", departmentId: "" }).ok);
  assert.ok(!validateManage({ severity: "LOW", auto: "maybe", assetId: "", projectId: "", departmentId: "" }).ok);
  const bad = validateManage({ severity: "LOW", auto: "no", assetId: "a b'; --", projectId: "", departmentId: "" });
  assert.ok(bad.ok && bad.assetId === null);
});

const read = (f: string) => readFileSync(f, "utf8");

test("source guards: secret checked before the body is read, route exempt from sign-in, pages and action gated", () => {
  const r = read("app/api/monitoring/kuma/route.ts");
  assert.ok(r.indexOf("tokenMatches(") > -1 && r.indexOf("tokenMatches(") < r.indexOf("req.text()"), "secret before body");
  assert.ok(r.includes("KUMA_WEBHOOK_SECRET") && r.includes("404"), "disabled without a secret");
  assert.match(read("middleware.ts"), /api\/monitoring\/kuma/);
  for (const f of ["app/monitoring/page.tsx", "app/monitoring/[id]/page.tsx"]) assert.ok(read(f).includes("can(user, \"tech.monitoring.read\")"), f);
  const a = read("app/monitoring/actions.ts");
  assert.ok(a.includes("can(user, \"tech.monitoring.manage\")") && a.includes('"monitor.write"') && a.includes('"denied"'));
  assert.ok(!/metadata:[^}]*(url|message)/.test(a), "audit lists field names only");
});

test("source guards: one incident per monitor, history deduplicated, recovery never closes", () => {
  const i = read("lib/monitoring-ingest.ts");
  assert.ok(i.includes("dedupeKey") && i.includes('status: { notIn: [...DONE_STATUSES] }'));
  assert.ok(!/status:\s*"(RESOLVED|CLOSED)"/.test(i), "ingest never resolves or closes an incident");
  const sql = read("prisma/migrations/20261210000000_monitoring/migration.sql");
  assert.ok(sql.includes("Incident_one_open_per_monitor") && read("prisma/migrations/20261211000001_incident_lifecycle_index/migration.sql").includes(`NOT IN ('RESOLVED', 'CLOSED')`));
  assert.ok(sql.includes("Incident_reporter_or_monitor") && sql.includes("IncidentEvent_actor_or_automatic"));
  const schema = read("prisma/schema.prisma");
  for (const t of ["model Monitor {", "model MonitorEvent {", "enum MonitorStatus {"]) assert.ok(schema.includes(t), t);
});

test("project names reach only people who may see the project; dashboard tile is behind the Technology guard", () => {
  assert.ok(read("app/monitoring/page.tsx").includes("visibleProjectWhere(user)"));
  assert.ok(read("app/monitoring/[id]/page.tsx").includes("visibleProjectWhere(user)"));
  const home = read("app/page.tsx");
  for (const l of home.split("\n").filter((x) => x.includes("db.monitor"))) assert.ok(l.includes('has("incidents")'), l);
});

test("incident notifications link to the incident", () => {
  assert.equal(notificationPath({ incidentId: "i1" }), "/incidents/i1");
});

test("lifecycle: statuses in schema and migration, root cause saved on identify, head notified on resolve, close needs resolved first", () => {
  const schema = read("prisma/schema.prisma");
  const en = schema.slice(schema.indexOf("enum IncidentStatus"), schema.indexOf("}", schema.indexOf("enum IncidentStatus")));
  for (const v of ["OPEN", "INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED", "CLOSED"]) assert.ok(en.includes(v), v);
  assert.ok(!en.includes("MITIGATED"));
  assert.ok(schema.includes("rootCause") && schema.includes("closedAt"));
  const a = read("app/incidents/actions.ts");
  assert.ok(a.includes("data.rootCause = ok.text") && a.includes("data.closedAt = new Date()") && a.includes("INCIDENT_RESOLVED_TITLE"));
  const sql = read("prisma/migrations/20261211000000_incident_lifecycle/migration.sql") + read("prisma/migrations/20261211000001_incident_lifecycle_index/migration.sql");
  assert.ok(sql.includes("RENAME VALUE 'MITIGATED' TO 'MONITORING'") && sql.includes("Incident_closed_after_resolved"));
  assert.ok(!read("prisma/migrations/20261211000000_incident_lifecycle/migration.sql").includes("'CLOSED'") || !/CHECK|INDEX/.test(read("prisma/migrations/20261211000000_incident_lifecycle/migration.sql").split("ADD VALUE 'CLOSED'")[1].replace(/ADD COLUMN[^;]*;/, "").replace(/--[^\n]*/g, "").replace(/ALTER TABLE "Incident" ADD CONSTRAINT "Incident_rootCause_len"[^;]*;/, "").replace(/UPDATE[^;]*;/g, "")), "the new value is not used in the migration that adds it");
});
