import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { EMPTY_WORK, canTakeHandover, describeWork, needsTakeover, offboardReasonLabel, totalWork, validateOffboard, validateReactivation, type OffboardContext, type OffboardInput } from "../lib/offboarding";

const read = (f: string) => readFileSync(f, "utf8");
const ctx = (over: Partial<OffboardContext> = {}): OffboardContext => ({
  actorId: "admin1",
  target: { id: "u1", email: "Sam@Example.com", status: "ACTIVE", systemRole: "MEMBER" },
  otherActiveAdmins: 1,
  work: { ...EMPTY_WORK },
  takeover: null,
  ...over,
});
const input = (over: Partial<OffboardInput> = {}): OffboardInput => ({ reason: "RESIGNED", note: "", confirmEmail: "sam@example.com", takeoverId: "", ...over });

test("a clean offboarding with no open work needs no takeover person", () => {
  const r = validateOffboard(input(), ctx());
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.reason, "RESIGNED"); assert.equal(r.note, null); assert.equal(r.takeoverId, null); }
});

test("typed email must match (case-insensitive, trimmed); anything else changes nothing", () => {
  assert.ok(validateOffboard(input({ confirmEmail: "  SAM@example.COM " }), ctx()).ok);
  for (const bad of ["", "sam@example.org", "sam", "other@example.com"]) assert.equal(validateOffboard(input({ confirmEmail: bad }), ctx()).ok, false, bad);
});

test("you cannot offboard yourself, an already-removed person, or the last active administrator", () => {
  assert.equal(validateOffboard(input(), ctx({ actorId: "u1" })).ok, false);
  assert.equal(validateOffboard(input(), ctx({ target: { id: "u1", email: "sam@example.com", status: "DEACTIVATED", systemRole: "MEMBER" } })).ok, false);
  const admin = { id: "u1", email: "sam@example.com", status: "ACTIVE", systemRole: "ADMIN" };
  assert.equal(validateOffboard(input(), ctx({ target: admin, otherActiveAdmins: 0 })).ok, false);
  assert.ok(validateOffboard(input(), ctx({ target: admin, otherActiveAdmins: 1 })).ok);
});

test("reason must be one of the known codes", () => {
  for (const bad of ["", "FIRED", "resigned", "__proto__", "constructor"]) assert.equal(validateOffboard(input({ reason: bad }), ctx()).ok, false, bad);
  for (const good of ["RESIGNED", "TERMINATED", "CONTRACT_ENDED", "OTHER"]) assert.ok(validateOffboard(input({ reason: good }), ctx()).ok, good);
  assert.equal(offboardReasonLabel("TERMINATED"), "Terminated (fired)");
  assert.equal(offboardReasonLabel("constructor"), "—");
  assert.equal(offboardReasonLabel(null), "—");
});

test("note: trimmed, length-limited, no control or direction-override characters", () => {
  const r = validateOffboard(input({ note: "  handed over keys \r\n done " }), ctx());
  assert.ok(r.ok && r.note === "handed over keys \n done");
  assert.equal(validateOffboard(input({ note: "x".repeat(501) }), ctx()).ok, false);
  assert.ok(validateOffboard(input({ note: "x".repeat(500) }), ctx()).ok);
  for (const bad of ["a\u0000b", "a‮b", "a⁦b"]) assert.equal(validateOffboard(input({ note: bad }), ctx()).ok, false, JSON.stringify(bad));
});

test("open work forces a takeover person; that person must be active and not the leaver", () => {
  const work = { ...EMPTY_WORK, tasks: 2, projects: 1 };
  assert.equal(validateOffboard(input(), ctx({ work })).ok, false, "no takeover chosen");
  assert.equal(validateOffboard(input({ takeoverId: "t1" }), ctx({ work, takeover: null })).ok, false, "unknown person");
  assert.equal(validateOffboard(input({ takeoverId: "t1" }), ctx({ work, takeover: { id: "t1", status: "DEACTIVATED" } })).ok, false, "inactive person");
  assert.equal(validateOffboard(input({ takeoverId: "u1" }), ctx({ work, takeover: { id: "u1", status: "ACTIVE" } })).ok, false, "the leaver themselves");
  const ok = validateOffboard(input({ takeoverId: "t1" }), ctx({ work, takeover: { id: "t1", status: "ACTIVE" } }));
  assert.ok(ok.ok && ok.takeoverId === "t1");
});

test("only work that must go to a person forces the choice; incidents, requests and assets can simply become unassigned", () => {
  assert.equal(needsTakeover({ ...EMPTY_WORK, incidents: 3, serviceRequests: 2, assets: 4 }), false);
  for (const k of ["tasks", "leads", "projects", "checklistItems", "handovers"] as const) assert.equal(needsTakeover({ ...EMPTY_WORK, [k]: 1 }), true, k);
  assert.ok(validateOffboard(input(), ctx({ work: { ...EMPTY_WORK, incidents: 3 } })).ok);
});

test("work summary lists only what exists", () => {
  assert.equal(describeWork(EMPTY_WORK), "");
  assert.equal(totalWork({ ...EMPTY_WORK, tasks: 2, leads: 1 }), 3);
  assert.equal(describeWork({ ...EMPTY_WORK, tasks: 2, assets: 1 }), "2 open tasks, 1 technical assets (will lose their owner)");
});

test("a handover moves only to someone in the receiving department who did not send it", () => {
  const h = { senderId: "s1", toDepartmentId: "d1" };
  assert.equal(canTakeHandover(h, { id: "t1", departmentIds: ["d1", "d2"] }), true);
  assert.equal(canTakeHandover(h, { id: "t1", departmentIds: ["d2"] }), false);
  assert.equal(canTakeHandover(h, { id: "s1", departmentIds: ["d1"] }), false);
});

test("reactivation only for someone who is not active", () => {
  assert.equal(validateReactivation({ status: "ACTIVE" }) !== null, true);
  assert.equal(validateReactivation({ status: "DEACTIVATED" }), null);
});

test("wiring: the action removes every kind of access in ONE transaction, is admin-only, and the page offers it", () => {
  const a = read("app/admin/users/actions.ts");
  const body = a.slice(a.indexOf("export async function offboardPerson"), a.indexOf("export async function reactivatePerson"));
  assert.ok(body.includes("await requireAdmin()"), "admin only");
  assert.equal((body.match(/db\.\$transaction/g) ?? []).length, 1, "one transaction");
  for (const needle of [
    'status: "DEACTIVATED"', "passwordHash: null", "passwordChangedAt: now", 'systemRole: "MEMBER"', "emailNotifications: false",
    "departmentMembership.deleteMany", "pulseContributor.deleteMany", 'emailStatus: "SKIPPED"', '"user.offboard"', "offboardedAt: now",
  ]) assert.ok(body.includes(needle), needle);
  // work is moved BEFORE the account is deactivated, inside the same transaction
  assert.ok(body.indexOf("task.findMany") < body.indexOf('status: "DEACTIVATED"'));
  assert.ok(body.indexOf("departmentMembership.deleteMany") < body.indexOf('status: "DEACTIVATED"'));
  // validation runs before any write
  assert.ok(body.indexOf("validateOffboard(") < body.indexOf("db.$transaction"));
  const page = read("app/admin/users/[id]/page.tsx");
  assert.ok(page.includes("action={offboardPerson}") && page.includes("action={reactivatePerson}") && page.includes("confirmEmail"));
  assert.ok(!/metadata:[^}]*(note|password|email)/.test(body.replace("metadata: { reason", "")), "audit never carries the note, password or email");
});

test("wiring: a deactivated person is refused on the next request, and sign-in refuses them", () => {
  const auth = read("lib/auth.ts");
  assert.ok(auth.includes('user.status !== "ACTIVE"') && auth.includes("isSessionStale"));
  assert.ok(auth.indexOf("passwordHash") > -1 && auth.includes("user?.passwordHash"));
});

test("migration: columns, all-or-nothing check and known reasons; schema has the same columns", () => {
  const dir = "prisma/migrations/20261219000000_offboarding_apps_status/migration.sql";
  assert.ok(existsSync(dir));
  const sql = read(dir);
  for (const c of ["offboardedAt", "offboardReason", "offboardNote", "offboardedById", "User_offboarding_shape", "'RESIGNED', 'TERMINATED', 'CONTRACT_ENDED', 'OTHER'"]) assert.ok(sql.includes(c), c);
  const schema = read("prisma/schema.prisma");
  for (const c of ["offboardedAt", "offboardReason", "offboardNote", "offboardedById"]) assert.ok(schema.includes(c), c);
});
