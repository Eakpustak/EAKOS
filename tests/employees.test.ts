import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canSeeInactive, canViewProfile, directoryWhere, parseFilters, tenureLabel, validateProfile } from "../lib/employees";

const mem = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const member = { id: "m", systemRole: "MEMBER", memberships: [mem("sales-and-marketing")] };
const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
const hrHead = { id: "h", systemRole: "MEMBER", memberships: [mem("human-resources", "HEAD")] };
const hrMember = { id: "h2", systemRole: "MEMBER", memberships: [mem("human-resources")] };
const TODAY = "2026-11-08";

test("only Administrators and the HR head may see deactivated people", () => {
  assert.ok(canSeeInactive(admin));
  assert.ok(canSeeInactive(hrHead));
  assert.ok(!canSeeInactive(member));
  assert.ok(!canSeeInactive(hrMember));
});

test("a status filter the viewer may not use falls back to active only", () => {
  assert.equal(parseFilters({ status: "ALL" }, member).status, "ACTIVE");
  assert.equal(parseFilters({ status: "DEACTIVATED" }, hrMember).status, "ACTIVE");
  assert.equal(parseFilters({ status: "ALL" }, hrHead).status, "ALL");
  assert.equal(parseFilters({ status: "DEACTIVATED" }, admin).status, "DEACTIVATED");
  assert.equal(parseFilters({ status: "bogus" }, admin).status, "ACTIVE");
});

test("the member's directory query can never include inactive people", () => {
  const f = parseFilters({ status: "ALL", q: "x" }, member);
  assert.deepEqual((directoryWhere(f) as { AND: unknown[] }).AND[0], { status: "ACTIVE" });
});

test("query parameters are cleaned and bounded", () => {
  const f = parseFilters({ q: "  ann   lee  " + "x".repeat(300), page: "-4" }, member);
  assert.ok(f.q.startsWith("ann lee x"));
  assert.ok(f.q.length <= 100);
  assert.equal(f.page, 1);
  assert.equal(parseFilters({ page: "abc" }, member).page, 1);
  assert.equal(parseFilters({ page: "99999" }, member).page, 1000);
  assert.equal(parseFilters({}, member).dept, "");
});

test("search matches name, email and designation; department filters by membership", () => {
  const w = directoryWhere(parseFilters({ q: "sales", dept: "d1" }, admin)) as { AND: any[] };
  assert.deepEqual(w.AND[1], { memberships: { some: { departmentId: "d1" } } });
  const keys = w.AND[2].OR.map((c: object) => Object.keys(c)[0]);
  assert.deepEqual(keys, ["displayName", "email", "designation"]);
  assert.deepEqual(directoryWhere(parseFilters({ status: "ALL" }, admin)), {});
});

test("an inactive person's profile is hidden from ordinary members", () => {
  assert.ok(canViewProfile(member, { status: "ACTIVE" }));
  assert.ok(!canViewProfile(member, { status: "DEACTIVATED" }));
  assert.ok(canViewProfile(hrHead, { status: "DEACTIVATED" }));
});

test("profile validation: designation", () => {
  assert.deepEqual(validateProfile("  Sales   Executive ", "", TODAY), { ok: true, designation: "Sales Executive", joinedOn: null });
  assert.deepEqual(validateProfile("", "", TODAY), { ok: true, designation: null, joinedOn: null });
  assert.equal(validateProfile("x".repeat(81), "", TODAY).ok, false);
  assert.equal(validateProfile("a\u0000b", "", TODAY).ok, false);
  assert.equal(validateProfile("a".repeat(80), "", TODAY).ok, true);
});

test("profile validation: joining date", () => {
  assert.equal(validateProfile("", "2024-02-29", TODAY).ok, true);
  assert.equal(validateProfile("", "2025-02-29", TODAY).ok, false, "not a real date");
  assert.equal(validateProfile("", "2024-13-01", TODAY).ok, false);
  assert.equal(validateProfile("", "08/11/2026", TODAY).ok, false);
  assert.equal(validateProfile("", "1979-12-31", TODAY).ok, false);
  assert.equal(validateProfile("", "2027-02-06", TODAY).ok, true, "90 days ahead is allowed");
  assert.equal(validateProfile("", "2027-02-07", TODAY).ok, false, "beyond 90 days ahead");
});

test("tenure label", () => {
  assert.equal(tenureLabel(null, TODAY), "");
  assert.equal(tenureLabel("2026-11-08", TODAY), "Joined today");
  assert.equal(tenureLabel("2026-11-12", TODAY), "Starts in 4 days");
  assert.equal(tenureLabel("2026-11-09", TODAY), "Starts in 1 day");
  assert.equal(tenureLabel("2026-10-27", TODAY), "12 days");
  assert.equal(tenureLabel("2026-06-08", TODAY), "5 months");
  assert.equal(tenureLabel("2024-08-09", TODAY), "2 years, 2 months", "day-of-month not yet reached");
  assert.equal(tenureLabel("2025-11-08", TODAY), "1 year");
  assert.equal(tenureLabel("garbage", TODAY), "");
});

// The directory must not select anything private.
test("directory and profile pages select no private fields", () => {
  for (const f of ["app/directory/page.tsx", "app/directory/[id]/page.tsx"]) {
    const src = readFileSync(f, "utf8");
    for (const bad of ["passwordHash", "systemRole: true", "emailNotifications", "mustChangePassword", "include:"]) {
      assert.ok(!src.includes(bad), `${f} must not use ${bad}`);
    }
  }
});

test("updateProfile is admin-only and audited", () => {
  const src = readFileSync("app/admin/users/actions.ts", "utf8");
  const body = src.slice(src.indexOf("export async function updateProfile"), src.indexOf("export async function setUserStatus"));
  assert.match(body, /requireAdmin\(\)/);
  assert.match(body, /action: "user\.profile"/);
});
