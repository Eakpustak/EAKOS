import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ESCALATION_FACTOR, escalationIntervalMs, escalationKey, escalationLink, escalationTitle, levelReached, planEscalations, type Candidate, type Planned,
} from "../lib/escalation";

const read = (p: string) => readFileSync(p, "utf8");
const T0 = new Date("2026-11-10T06:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000, HOUR = 3_600_000;
const cand = (over: Partial<Candidate> = {}): Candidate => ({ kind: "handover", itemId: "h1", clockStart: T0, limitMs: MIN, ownerId: "owner", headIds: ["head"], ...over });

/** The slice 4.2 gate in memory: the job runs again and again and keeps what it sent, as the Escalation table does. */
function simulate(cands: Candidate[], times: number[]) {
  const sent = new Set<string>();
  const notices: { at: number; userId: string; level: number; kind: string }[] = [];
  for (const t of times) {
    for (const p of planEscalations(cands, at(t), sent)) {
      sent.add(escalationKey(p.kind, p.itemId, p.level, p.clockStart));
      for (const userId of p.recipientIds) notices.push({ at: t, userId, level: p.level, kind: p.kind });
    }
  }
  return notices;
}

test("levels: none before the limit, 1 at the limit, 2 at twice the limit", () => {
  assert.equal(ESCALATION_FACTOR, 2);
  assert.equal(levelReached(T0, at(MIN - 1), MIN), 0);
  assert.equal(levelReached(T0, at(MIN), MIN), 1);
  assert.equal(levelReached(T0, at(2 * MIN - 1), MIN), 1);
  assert.equal(levelReached(T0, at(2 * MIN), MIN), 2);
  for (const bad of [0, -1, NaN, Infinity]) assert.equal(levelReached(T0, at(10 * HOUR), bad), 0, String(bad));
});

test("GATE (minutes): a stalled handover gives exactly one owner notice and one head escalation, however often the job runs", () => {
  const every10s = Array.from({ length: 60 }, (_, i) => i * 10_000);
  const n = simulate([cand()], every10s);
  assert.deepEqual(n.map((x) => [x.userId, x.level]), [["owner", 1], ["head", 2]]);
  assert.equal(n[0].at, MIN, "the owner is told at the limit");
  assert.equal(n[1].at, 2 * MIN, "the head is told at twice the limit");
});

test("nothing is sent before the limit; the head is not told at the first threshold", () => {
  assert.deepEqual(simulate([cand()], [0, 30_000, MIN - 1]), []);
  assert.deepEqual(simulate([cand()], [MIN, MIN + 1, 2 * MIN - 1]).map((x) => x.userId), ["owner"]);
});

test("a job that was down: the owner notice comes first, then the head, in one run, once", () => {
  const first = planEscalations([cand()], at(10 * MIN), new Set());
  assert.deepEqual(first.map((p) => [p.level, p.recipientIds]), [[1, ["owner"]], [2, ["head"]]]);
  assert.deepEqual(simulate([cand()], [10 * MIN, 11 * MIN, 99 * MIN]).length, 2);
});

test("the owner is also the head: told once, nobody else to escalate to", () => {
  assert.deepEqual(simulate([cand({ headIds: ["owner"] })], [MIN, 3 * MIN]).map((x) => [x.userId, x.level]), [["owner", 1]]);
});

test("no active owner: the heads are told at level 1, then at level 2; with no heads either, nothing is sent", () => {
  assert.deepEqual(simulate([cand({ ownerId: null, headIds: ["h1", "h2", "h1"] })], [MIN, 2 * MIN]).map((x) => [x.userId, x.level]), [["h1", 1], ["h2", 1], ["h1", 2], ["h2", 2]]);
  assert.deepEqual(simulate([cand({ ownerId: null, headIds: [] })], [MIN, 5 * MIN]), []);
  assert.deepEqual(simulate([cand({ headIds: [] })], [MIN, 5 * MIN]).map((x) => x.level), [1], "no head: only the owner");
});

test("new activity starts a new episode and may notify again; the same episode never does", () => {
  const sent = new Set<string>();
  const run = (c: Candidate, t: number) => planEscalations([c], at(t), sent).map((p) => { sent.add(escalationKey(p.kind, p.itemId, p.level, p.clockStart)); return p; });
  assert.equal(run(cand({ kind: "deal", itemId: "d1" }), MIN).length, 1);
  assert.equal(run(cand({ kind: "deal", itemId: "d1" }), MIN + 5).length, 0);
  const later = cand({ kind: "deal", itemId: "d1", clockStart: at(10 * MIN) });
  assert.equal(run(later, 10 * MIN + 30_000).length, 0, "activity just happened");
  assert.equal(run(later, 11 * MIN).length, 1, "stalled again: a new notice");
});

test("kinds and items are independent; keys differ by kind, item, level and clock start", () => {
  const keys = new Set([escalationKey("handover", "a", 1, T0), escalationKey("deal", "a", 1, T0), escalationKey("handover", "b", 1, T0), escalationKey("handover", "a", 2, T0), escalationKey("handover", "a", 1, at(1))]);
  assert.equal(keys.size, 5);
  const n = simulate([cand({ itemId: "h1" }), cand({ kind: "deal", itemId: "d1", ownerId: "rep", headIds: ["salesHead"] }), cand({ kind: "project", itemId: "p1", ownerId: "lead", headIds: ["techHead"] })], [MIN, 2 * MIN]);
  assert.deepEqual(n.map((x) => `${x.kind}:${x.userId}:${x.level}`).sort(), ["deal:rep:1", "deal:salesHead:2", "handover:head:2", "handover:owner:1", "project:lead:1", "project:techHead:2"]);
});

test("a bad limit sends nothing", () => {
  for (const limitMs of [0, -5, NaN]) assert.deepEqual(simulate([cand({ limitMs })], [10 * HOUR]), []);
});

test("titles say what is overdue and since when, and carry no names, ids or amounts", () => {
  const sent = at(0);
  const now = new Date(T0.getTime() + 30 * HOUR);
  assert.equal(escalationTitle("handover", 1, sent, now), "A handover has waited for acknowledgement for 30h (since 2026-11-10)");
  assert.equal(escalationTitle("deal", 2, sent, new Date(T0.getTime() + 20 * 24 * HOUR)), "Escalation: a deal has had no activity for 20d (since 2026-11-10)");
  assert.equal(escalationTitle("project", 1, sent, now), "A project has had no update for 30h (since 2026-11-10)");
  const p: Planned[] = planEscalations([cand({ itemId: "cl9secretid" })], at(5 * MIN), new Set());
  for (const x of p) assert.doesNotMatch(x.title, /cl9secretid|owner|head/);
});

test("notifications link to the record through the column the notification page already routes", () => {
  assert.deepEqual(escalationLink("handover", "h"), { handoverId: "h" });
  assert.deepEqual(escalationLink("deal", "d"), { leadId: "d" });
  assert.deepEqual(escalationLink("project", "p"), { projectId: "p" });
});

test("interval: default 5 minutes, clamped to 5..3600 seconds", () => {
  assert.equal(escalationIntervalMs(undefined), 300_000);
  assert.equal(escalationIntervalMs(""), 300_000);
  assert.equal(escalationIntervalMs("abc"), 300_000);
  assert.equal(escalationIntervalMs("1"), 5_000);
  assert.equal(escalationIntervalMs("60"), 60_000);
  assert.equal(escalationIntervalMs("99999"), 3_600_000);
});

// ---- the server code, the migration and the wiring (no database here, so these pin the shape) -------------------------------
test("runner: the idempotency row and the notifications are written in one transaction; a repeat is skipped, not retried", () => {
  const s = read("lib/escalation-server.ts");
  const tx = s.slice(s.indexOf("db.$transaction"), s.indexOf("run.sent++"));
  assert.ok(tx.includes("tx.escalation.create") && tx.includes("tx.notification.createMany"), "both in the transaction");
  assert.ok(s.includes('"P2002"') && s.includes("run.skipped++"));
  const owners = s.slice(s.indexOf("async function activeAmong"), s.indexOf("async function headsByDepartment"));
  const heads = s.slice(s.indexOf("async function headsByDepartment"));
  assert.ok(owners.includes('status: "ACTIVE"'), "an owner who is not active is not told");
  assert.ok(heads.includes('type: "HEAD"') && heads.includes('status: "ACTIVE"'), "only active heads are told");
  assert.ok(s.includes("planEscalations(") && s.includes("escalationKey("), "already-sent notices are read before planning");
  assert.match(s, /failed\.push\(kind\)/, "a failing kind is reported, not swallowed");
});

test("runner: reads only what a notice needs and uses the saved limits", () => {
  const s = read("lib/escalation-server.ts");
  assert.ok(s.includes("loadSla()") && s.includes("sla.ackHours") && s.includes("sla.dealStageDays") && s.includes("sla.projectUpdateDays"));
  assert.doesNotMatch(s, /organizationName|contactName|email|title: true|description/, "no client or personal field is selected");
  assert.ok(s.includes('status: "PENDING"') && s.includes("OPEN_STAGES") && s.includes("OPEN_PROJECT_STATES"));
});

test("migration and schema agree: unique idempotency key, checked kind and level, no foreign keys", () => {
  const m = read("prisma/migrations/20261222000000_escalations/migration.sql");
  assert.ok(m.includes('CREATE UNIQUE INDEX "Escalation_kind_itemId_level_clockStart_key" ON "Escalation"("kind", "itemId", "level", "clockStart")'));
  assert.ok(m.includes("'handover', 'deal', 'project'") && m.includes("IN (1, 2)"));
  assert.doesNotMatch(m, /FOREIGN KEY|REFERENCES/);
  const sc = read("prisma/schema.prisma");
  assert.ok(sc.includes("@@unique([kind, itemId, level, clockStart])"));
  assert.ok(sc.slice(sc.indexOf("model Escalation")).split("}")[0].indexOf("@relation") === -1);
});

test("the worker starts from instrumentation, can be switched off, and never overlaps itself", () => {
  assert.ok(read("instrumentation.ts").includes("startEscalationWorker()"));
  const w = read("lib/escalation-worker.ts");
  assert.ok(w.includes('ESCALATION_JOB') && w.includes('"off"') && w.includes("if (running) return;") && w.includes("unref"));
  assert.ok(read("docker-compose.yml").includes("ESCALATION_INTERVAL_SECONDS") && read("docker-compose.yml").includes("ESCALATION_JOB"));
  assert.ok(read(".env.example").includes("ESCALATION_JOB=on"));
});
