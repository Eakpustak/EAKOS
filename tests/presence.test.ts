import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  BEAT_SECONDS, IDLE_SECONDS, LIVE_SECONDS, MAX_GAP_SECONDS, MIN_BEAT_SECONDS, activeShare, addDays, ago, averageActiveSeconds, canViewTeamPresence,
  dayKey, dayLabel, formatDuration, isDayKey, lastDays, maySeePresenceOf, originAllowed, parseBeat, pickDay, planBeat, presenceReadWhere,
  presenceScope, statusOf,
} from "../lib/presence";
import { can, permissionByKey } from "../lib/permissions";
import { navGroups, type NavCounts } from "../lib/nav";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const who = (id: string, ...ms: ReturnType<typeof m>[]) => ({ id, systemRole: "MEMBER", memberships: ms });
const T0 = new Date("2026-11-13T05:00:00.000Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);
const read = (f: string) => readFileSync(f, "utf8");

// ---- crediting time -----------------------------------------------------------------------------------------

test("first beat marks the person seen and credits nothing", () => {
  assert.deepEqual(planBeat(null, "ACTIVE", T0), { kind: "start" });
});
test("a beat one interval later credits the gap to the state it reports", () => {
  assert.deepEqual(planBeat(T0, "ACTIVE", at(BEAT_SECONDS)), { kind: "credit", state: "ACTIVE", seconds: 30 });
  assert.deepEqual(planBeat(T0, "AWAY", at(BEAT_SECONDS)), { kind: "credit", state: "AWAY", seconds: 30 });
});
test("a beat sooner than the minimum is ignored (two tabs, a retry), at the exact boundary it counts", () => {
  assert.deepEqual(planBeat(T0, "ACTIVE", at(MIN_BEAT_SECONDS - 1)), { kind: "skip" });
  assert.deepEqual(planBeat(T0, "ACTIVE", at(0)), { kind: "skip" });
  assert.equal(planBeat(T0, "ACTIVE", at(MIN_BEAT_SECONDS)).kind, "credit");
});
test("a long silence credits nothing: closed laptop time is never counted, at the exact boundary it still counts", () => {
  assert.equal(planBeat(T0, "ACTIVE", at(MAX_GAP_SECONDS)).kind, "credit");
  assert.deepEqual(planBeat(T0, "ACTIVE", at(MAX_GAP_SECONDS + 1)), { kind: "start" });
  assert.deepEqual(planBeat(T0, "ACTIVE", at(8 * 3600)), { kind: "start" });
});
test("a clock that went backwards or an invalid date changes nothing", () => {
  assert.deepEqual(planBeat(at(100), "ACTIVE", T0), { kind: "skip" });
  assert.deepEqual(planBeat(new Date("nope"), "ACTIVE", T0), { kind: "skip" });
});
test("a person cannot earn more than the time that passed: summing credits over a run equals the elapsed time", () => {
  let last: Date | null = null, total = 0;
  for (let s = 0; s <= 600; s += 30) {
    const p = planBeat(last, "ACTIVE", at(s));
    if (p.kind === "credit") total += p.seconds;
    if (p.kind !== "skip") last = at(s);
  }
  assert.equal(total, 600);
});

// ---- status -----------------------------------------------------------------------------------------------

test("status: no data or no beat is offline; live beats show their state; older than the window is offline", () => {
  assert.equal(statusOf(null, T0), "OFFLINE");
  assert.equal(statusOf({ lastSeenAt: null, lastState: "ACTIVE" }, T0), "OFFLINE");
  assert.equal(statusOf({ lastSeenAt: T0, lastState: "ACTIVE" }, at(LIVE_SECONDS)), "ACTIVE");
  assert.equal(statusOf({ lastSeenAt: T0, lastState: "AWAY" }, at(LIVE_SECONDS)), "AWAY");
  assert.equal(statusOf({ lastSeenAt: T0, lastState: "ACTIVE" }, at(LIVE_SECONDS + 1)), "OFFLINE");
  assert.equal(statusOf({ lastSeenAt: at(5), lastState: "ACTIVE" }, T0), "ACTIVE", "small clock skew counts as just seen");
  assert.equal(statusOf({ lastSeenAt: T0, lastState: "garbage" }, at(1)), "AWAY", "an unknown stored state is never shown as active");
});
test("the window outlasts one missed beat but not three", () => {
  assert.ok(LIVE_SECONDS > BEAT_SECONDS * 2 && LIVE_SECONDS <= BEAT_SECONDS * 3);
  assert.ok(MAX_GAP_SECONDS >= LIVE_SECONDS);
  assert.ok(IDLE_SECONDS >= 60);
});

// ---- input ------------------------------------------------------------------------------------------------

test("parseBeat accepts exactly the two states and nothing else", () => {
  assert.equal(parseBeat({ state: "active" }), "ACTIVE");
  assert.equal(parseBeat({ state: "away" }), "AWAY");
  for (const bad of [null, undefined, "active", 1, [], {}, { state: "ACTIVE" }, { state: "offline" }, { state: ["active"] }, { State: "active" }]) assert.equal(parseBeat(bad), null);
});
test("extra fields in a beat are ignored: the person comes from the session, never the body", () => {
  assert.equal(parseBeat({ state: "active", userId: "someone-else", seconds: 99999 }), "ACTIVE");
});
test("origin check: same host or no Origin passes; another site or garbage is refused", () => {
  assert.ok(originAllowed(null, "app.example.com"));
  assert.ok(originAllowed("https://app.example.com", "app.example.com"));
  assert.ok(!originAllowed("https://evil.example.com", "app.example.com"));
  assert.ok(!originAllowed("not a url", "app.example.com"));
  assert.ok(!originAllowed("https://app.example.com", null));
});

// ---- access -----------------------------------------------------------------------------------------------

const hr = who("hr", m("human-resources", "HEAD"));
const mgmt = who("mg", m("management", "HEAD"));
const salesHead = who("sh", m("sales-and-marketing", "HEAD"));
const techHead = who("th", m("technology", "HEAD"));
const salesMember = who("sm", m("sales-and-marketing"));
const techMember = who("tm", m("technology"));
const admin = { id: "ad", systemRole: "ADMIN", memberships: [] as ReturnType<typeof m>[] };
const adminHeadOfNothing = admin;
const people = [hr, mgmt, salesHead, techHead, salesMember, techMember, admin];

test("team view: only department heads; members and the Administrator role alone get nothing", () => {
  assert.deepEqual(people.filter(canViewTeamPresence).map((p) => p.id), ["hr", "mg", "sh", "th"]);
  assert.ok(!canViewTeamPresence(adminHeadOfNothing));
});
test("scope: HR and Management heads see all; other heads see only the departments they lead", () => {
  assert.equal(presenceScope(hr).all, true);
  assert.equal(presenceScope(mgmt).all, true);
  assert.deepEqual(presenceScope(salesHead), { all: false, departmentIds: ["d-sales-and-marketing"] });
  assert.deepEqual(presenceScope(salesMember), { all: false, departmentIds: [] });
});
test("a person's page: oneself always; HR and Management anyone; a head only their own department; nobody else", () => {
  const sales = { id: "x1", memberships: [{ departmentId: "d-sales-and-marketing" }] };
  const tech = { id: "x2", memberships: [{ departmentId: "d-technology" }] };
  const none = { id: "x3", memberships: [] };
  assert.ok(maySeePresenceOf(salesMember, { id: "sm", memberships: [] }), "own record");
  assert.ok(maySeePresenceOf(hr, sales) && maySeePresenceOf(hr, tech) && maySeePresenceOf(hr, none));
  assert.ok(maySeePresenceOf(mgmt, sales) && maySeePresenceOf(mgmt, none));
  assert.ok(maySeePresenceOf(salesHead, sales));
  assert.ok(!maySeePresenceOf(salesHead, tech), "another department's person, found by changing the id");
  assert.ok(!maySeePresenceOf(salesHead, none));
  assert.ok(!maySeePresenceOf(salesMember, sales), "a colleague in the same department");
  assert.ok(!maySeePresenceOf(techMember, sales));
  assert.ok(!maySeePresenceOf(admin, sales), "Administrator role alone (RULES 2.7)");
  assert.ok(!maySeePresenceOf(admin, none));
});
test("a head of two departments sees both and nothing else", () => {
  const two = who("two", m("sales-and-marketing", "HEAD"), m("technology", "HEAD"), m("operations"));
  assert.ok(maySeePresenceOf(two, { id: "a", memberships: [{ departmentId: "d-technology" }] }));
  assert.ok(!maySeePresenceOf(two, { id: "b", memberships: [{ departmentId: "d-operations" }] }), "a department they only belong to");
});
test("team list filter: deny by default, scoped for a head, open for HR and Management, active people only", () => {
  assert.deepEqual(presenceReadWhere(salesMember), { id: "sm", status: "ACTIVE" });
  assert.deepEqual(presenceReadWhere(admin), { id: "ad", status: "ACTIVE" });
  assert.deepEqual(presenceReadWhere(hr), { status: "ACTIVE" });
  assert.deepEqual(presenceReadWhere(mgmt), { status: "ACTIVE" });
  assert.deepEqual(presenceReadWhere(salesHead), { status: "ACTIVE", memberships: { some: { departmentId: { in: ["d-sales-and-marketing"] } } } });
});
test("catalogue: the permission exists, is role-level, and agrees with the predicate", () => {
  const p = permissionByKey("people.presence.read");
  assert.ok(p && p.check !== null && p.area === "people");
  for (const u of people) assert.equal(can(u, "people.presence.read"), canViewTeamPresence(u));
});

// ---- days and wording -------------------------------------------------------------------------------------

test("day keys use the company timezone, not UTC", () => {
  const lateUtc = new Date("2026-11-12T20:00:00.000Z"); // 01:30 on the 13th in India
  assert.equal(dayKey(lateUtc, "Asia/Kolkata"), "2026-11-13");
  assert.equal(dayKey(lateUtc, "UTC"), "2026-11-12");
});
test("day arithmetic and validation", () => {
  assert.equal(addDays("2026-11-13", -13), "2026-10-31");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(lastDays("2026-11-13", 3), ["2026-11-13", "2026-11-12", "2026-11-11"]);
  assert.equal(lastDays("2026-11-13").length, 14);
  assert.ok(isDayKey("2026-02-28") && !isDayKey("2026-02-30") && !isDayKey("2026-2-3") && !isDayKey("") && !isDayKey("2026-13-01"));
  assert.equal(dayLabel("2026-11-09"), "Mon 9 Nov");
});
test("the day in the URL: today when missing, bad, in the future or past the retention window", () => {
  const today = "2026-11-13";
  assert.equal(pickDay("2026-11-10", today), "2026-11-10");
  assert.equal(pickDay("2026-11-13", today), today);
  assert.equal(pickDay("2026-11-14", today), today);
  assert.equal(pickDay("junk", today), today);
  assert.equal(pickDay("2020-01-01", today), today);
  assert.equal(pickDay("2026-05-18", today), "2026-05-18", "exactly 179 days back is still allowed");
});
test("durations read plainly and never go negative", () => {
  assert.equal(formatDuration(0), "0m");
  assert.equal(formatDuration(-5), "0m");
  assert.equal(formatDuration(45), "<1m");
  assert.equal(formatDuration(60), "1m");
  assert.equal(formatDuration(3599), "59m");
  assert.equal(formatDuration(3600), "1h 00m");
  assert.equal(formatDuration(3600 * 7 + 60 * 5), "7h 05m");
});
test("ago: just now, minutes, hours, and null (the page prints the date) after a day", () => {
  assert.equal(ago(null, T0), null);
  assert.equal(ago(at(-10), T0), "Just now");
  assert.equal(ago(T0, at(59)), "Just now");
  assert.equal(ago(T0, at(60)), "1 min ago");
  assert.equal(ago(T0, at(3 * 3600)), "3 h ago");
  assert.equal(ago(T0, at(86400)), null);
});
test("averages: only days the person was seen, never a fake zero", () => {
  const rows = [
    { day: "2026-11-13", activeSeconds: 3600, awaySeconds: 600 },
    { day: "2026-11-12", activeSeconds: 7200, awaySeconds: 0 },
    { day: "2026-11-11", activeSeconds: 0, awaySeconds: 0 },
    { day: "2026-10-01", activeSeconds: 99999, awaySeconds: 0 },
  ];
  assert.equal(averageActiveSeconds(rows, ["2026-11-13", "2026-11-12", "2026-11-11"]), 5400);
  assert.equal(averageActiveSeconds(rows, ["2026-11-10"]), null);
  assert.equal(averageActiveSeconds([], ["2026-11-13"]), null);
  assert.equal(activeShare({ activeSeconds: 3600, awaySeconds: 1200 }), 75);
  assert.equal(activeShare({ activeSeconds: 0, awaySeconds: 0 }), null);
});

// ---- wiring (source-text checks: no database or browser here) ---------------------------------------------

const nav = (u: ReturnType<typeof who>) => navGroups(u, u.memberships.some((x) => x.type === "HEAD"), { unread: 0, awaitingHandovers: 0, openCaseItems: 0, assignedService: 0, renewalsAttention: 0, openIncidents: 0, pulseReview: 0, ownDocs: 0, ownSalary: 0, meetingsNeedOutcome: 0 } as NavCounts).flatMap((g) => g.items).filter((i) => i.key === "presence");
test("sidebar: heads get Team activity; everyone else gets My activity (the page sends them to their own record)", () => {
  assert.deepEqual(nav(salesHead).map((i) => [i.label, i.href]), [["Team activity", "/presence"]]);
  assert.deepEqual(nav(salesMember).map((i) => [i.label, i.href]), [["My activity", "/presence"]]);
  assert.deepEqual(nav(admin).map((i) => i.label), ["My activity"]);
  assert.ok(existsSync("app/presence/page.tsx") && existsSync("app/presence/people/[id]/page.tsx"));
  assert.match(read("app/presence/page.tsx"), /redirect\(`\/presence\/people\/\$\{encodeURIComponent\(user\.id\)\}`\)/, "a non-head is sent to their own page");
});
test("the heartbeat route: origin and session first, the person from the session, a size cap, no other field read", () => {
  const src = read("app/api/presence/route.ts");
  assert.ok(src.indexOf("originAllowed(req") < src.indexOf("await getServerSession("), "origin before session");
  assert.ok(src.indexOf("await getServerSession(") < src.indexOf("req.text()"), "session before the body is read");
  assert.match(src, /status !== "ACTIVE"/);
  assert.match(src, /isSessionStale/);
  assert.match(src, /MAX_BODY_BYTES/);
  assert.doesNotMatch(src, /body\.(userId|id|seconds)|\.userId/);
  assert.match(src, /recordBeat\(id, state\)/);
});
test("the team page gates with the catalogue before any query, and every view of someone else is audited", () => {
  const team = read("app/presence/page.tsx");
  assert.match(team, /can\(user, "people\.presence\.read"\)/);
  assert.ok(team.indexOf('can(user, "people.presence.read")') < team.indexOf("db."), "gate before first query");
  assert.match(team, /auditView\(user\.id, "presence\.view_team"/);
  const person = read("app/presence/people/[id]/page.tsx");
  assert.match(person, /maySeePresenceOf\(user, subject\)/);
  assert.ok(person.indexOf("maySeePresenceOf") < person.indexOf("readPerson("), "access check before the readers");
  assert.match(person, /presence\.view_person/);
  assert.match(person, /"denied"/);
});
test("the heartbeat component sends one word and reads no content", () => {
  // code only, not the comments that explain it
  const src = read("lib/presence-client.tsx").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.match(src, /state: active \? "active" : "away"/);
  assert.doesNotMatch(src, /\.key\b|\.code\b|clipboard|getDisplayMedia|screen|\.value\b|innerText|textContent|geolocation/, "no keys, screen, text or location");
  assert.match(read("lib/shell.tsx"), /<PresenceBeat \/>/);
});
test("sign-in records the last login but can never block a sign-in", () => {
  const src = read("lib/auth.ts");
  assert.match(src, /try \{ await recordLogin\(user\.id\); \} catch/);
  assert.ok(src.indexOf('outcome: "success"') < src.indexOf("recordLogin(user.id)"), "only after a successful, audited sign-in");
});
test("the retention window is applied when the first beat of a day is recorded", () => {
  assert.match(read("lib/presence-server.ts"), /presenceDay\.deleteMany\(\{ where: \{ userId, day: \{ lt: addDays\(day, -RETENTION_DAYS\) \} \} \}\)/);
});
test("migration: tables, cascade, and the invariants are in the database", () => {
  const sql = read("prisma/migrations/20261226000000_presence/migration.sql");
  for (const t of ["PresenceStatus", "PresenceDay"]) assert.match(sql, new RegExp(`CREATE TABLE "${t}"`));
  assert.match(sql, /UNIQUE INDEX "PresenceDay_userId_day_key"/);
  assert.match(sql, /"lastState" IN \('ACTIVE', 'AWAY'\)/);
  assert.match(sql, /"activeSeconds" >= 0 AND "awaySeconds" >= 0/);
  assert.match(sql, /"lastSeenAt" >= "firstSeenAt"/);
  assert.match(sql, /ON DELETE CASCADE/);
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /model PresenceStatus \{/);
  assert.match(schema, /model PresenceDay \{[\s\S]*@@unique\(\[userId, day\]\)/);
  assert.match(schema, /presenceStatus\s+PresenceStatus\?/);
  assert.match(schema, /presenceDays\s+PresenceDay\[\]/);
});
