import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OWNER_LABEL, canAssignRole, peopleRows, roleNameKey, validateRoleName } from "../lib/project-roles";

test("role names are cleaned and keyed case-insensitively", () => {
  assert.deepEqual(validateRoleName("  Business   Analyst "), { ok: true, name: "Business Analyst", nameKey: "business analyst" });
  assert.equal(roleNameKey("DEVELOPER "), roleNameKey("developer"));
  assert.equal(roleNameKey("Ｄeveloper"), "developer", "NFKC folds look-alike forms");
});

test("role name limits and reserved label", () => {
  assert.equal(validateRoleName("a").ok, false);
  assert.equal(validateRoleName("x".repeat(41)).ok, false);
  assert.equal(validateRoleName("x".repeat(40)).ok, true);
  assert.equal(validateRoleName("bad\u0007name").ok, false);
  assert.equal(validateRoleName("project   OWNER").ok, false, "reserved for the owner");
  assert.equal(validateRoleName("   ").ok, false);
});

test("only active roles can be assigned", () => {
  assert.ok(canAssignRole({ active: true }));
  assert.ok(!canAssignRole({ active: false }));
  assert.ok(!canAssignRole(null));
  assert.ok(!canAssignRole(undefined));
});

const owner = { id: "o", displayName: "Yash", status: "ACTIVE" };
const mem = (userId: string, name: string, role: string, status = "ACTIVE") => ({ userId, user: { displayName: name, status }, role: { name: role } });

test("people list: owner first and labelled as owner; members show their stored role", () => {
  const rows = peopleRows(owner, [mem("b", "Employee B", "Developer"), mem("c", "Employee C", "Reviewer")]);
  assert.deepEqual(rows.map((r) => [r.name, r.label, r.isOwner]), [
    ["Yash", OWNER_LABEL, true], ["Employee B", "Developer", false], ["Employee C", "Reviewer", false],
  ]);
});

test("people list: a duplicate or the owner appearing as a member is listed once", () => {
  const rows = peopleRows(owner, [mem("o", "Yash", "Developer"), mem("b", "B", "Tester"), mem("b", "B", "Reviewer")]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].label, OWNER_LABEL);
  assert.equal(rows[1].label, "Tester");
});

test("people list flags deactivated people", () => {
  const rows = peopleRows({ ...owner, status: "DEACTIVATED" }, [mem("b", "B", "Tester", "DEACTIVATED")]);
  assert.ok(rows.every((r) => r.deactivated));
});

test("member actions take the role from the stored list, active only, and are audited", () => {
  const src = readFileSync("app/projects/actions.ts", "utf8");
  for (const fn of ["addMember", "changeMemberRole"]) {
    const body = src.slice(src.indexOf(`export async function ${fn}`));
    const head = body.slice(0, body.indexOf("\nexport async function ", 10) > 0 ? body.indexOf("\nexport async function ", 10) : undefined);
    assert.match(head, /db\.projectRole\.findUnique/, `${fn} looks the role up`);
    assert.match(head, /canAssignRole\(role\)/, `${fn} requires an active role`);
    assert.match(head, /loadManageable/, `${fn} requires manage rights`);
  }
  assert.match(src, /project\.member_role/);
});

test("admin role actions all require an administrator and are audited", () => {
  const src = readFileSync("app/admin/project-roles/actions.ts", "utf8");
  const fns = src.split("export async function ").slice(1);
  assert.equal(fns.length, 3);
  for (const f of fns) {
    assert.match(f, /requireAdmin\(\)/);
    assert.match(f, /auditEvent\.create/);
  }
  assert.ok(!/projectRole\.delete/.test(src), "roles are never deleted");
});

test("the project page shows the stored role, not an inferred label", () => {
  const src = readFileSync("app/projects/[id]/page.tsx", "utf8");
  assert.ok(!src.includes("Delivery owner"), "old ambiguous owner label is gone");
  assert.ok(!/sub=\{[^}]*"Member"/.test(src), "no hard-coded Member label");
  assert.ok(src.includes("peopleRows("));
});
