import { test } from "node:test";
import assert from "node:assert/strict";
import { droppedHeadships, normalizeMemberships, readMembershipForm, sameMemberships, sortForDisplay } from "../lib/memberships";

const valid = new Set(["tech", "hr", "sales", "ops"]);

test("one department: becomes the primary member", () => {
  const r = normalizeMemberships({ member: ["tech"], head: [], primary: null }, valid);
  assert.deepEqual(r, { ok: true, rows: [{ departmentId: "tech", type: "MEMBER", isPrimary: true }] });
});

test("several departments: exactly one primary, head flag per department", () => {
  const r = normalizeMemberships({ member: ["tech", "hr", "sales"], head: ["hr"], primary: "hr" }, valid);
  assert.ok(r.ok);
  assert.deepEqual(r.rows.map((x) => [x.departmentId, x.type, x.isPrimary]), [["tech", "MEMBER", false], ["hr", "HEAD", true], ["sales", "MEMBER", false]]);
  assert.equal(r.rows.filter((x) => x.isPrimary).length, 1);
});

test("head implies member even if the member box was not ticked", () => {
  const r = normalizeMemberships({ member: ["tech"], head: ["ops"], primary: "tech" }, valid);
  assert.ok(r.ok);
  assert.deepEqual(r.rows.map((x) => [x.departmentId, x.type]), [["tech", "MEMBER"], ["ops", "HEAD"]]);
});

test("a primary that is not one of the departments falls back to the first", () => {
  const r = normalizeMemberships({ member: ["hr", "tech"], head: [], primary: "sales" }, valid);
  assert.ok(r.ok);
  assert.equal(r.rows.find((x) => x.isPrimary)!.departmentId, "hr");
  const none = normalizeMemberships({ member: ["tech", "hr"], head: [], primary: null }, valid);
  assert.ok(none.ok); assert.equal(none.rows.filter((x) => x.isPrimary).length, 1);
});

test("duplicates and blanks are ignored", () => {
  const r = normalizeMemberships({ member: ["tech", "tech", " ", "hr"], head: ["tech"], primary: null }, valid);
  assert.ok(r.ok);
  assert.deepEqual(r.rows.map((x) => x.departmentId), ["tech", "hr"]);
});

test("nothing chosen is an error; an unknown department is an error", () => {
  assert.deepEqual(normalizeMemberships({ member: [], head: [], primary: null }, valid), { ok: false, error: "Choose at least one department." });
  const bad = normalizeMemberships({ member: ["tech", "ghost"], head: [], primary: null }, valid);
  assert.equal(bad.ok, false);
});

test("reads repeated form fields", () => {
  const fd = new FormData();
  fd.append("dept", "tech"); fd.append("dept", "hr"); fd.append("head", "hr"); fd.append("primary", "hr");
  assert.deepEqual(readMembershipForm(fd), { member: ["tech", "hr"], head: ["hr"], primary: "hr" });
  const empty = readMembershipForm(new FormData());
  assert.deepEqual(empty, { member: [], head: [], primary: null });
});

test("dropped headships: only departments that lost a head", () => {
  const before = [{ departmentId: "tech", type: "HEAD", isPrimary: true }, { departmentId: "hr", type: "HEAD", isPrimary: false }, { departmentId: "ops", type: "MEMBER", isPrimary: false }] as const;
  const after = [{ departmentId: "tech", type: "MEMBER", isPrimary: true }, { departmentId: "hr", type: "HEAD", isPrimary: false }] as const;
  assert.deepEqual(droppedHeadships([...before], [...after]), ["tech"]);
});

test("same memberships ignores order", () => {
  const a = [{ departmentId: "a", type: "MEMBER", isPrimary: true }, { departmentId: "b", type: "HEAD", isPrimary: false }] as const;
  const b = [{ departmentId: "b", type: "HEAD", isPrimary: false }, { departmentId: "a", type: "MEMBER", isPrimary: true }] as const;
  assert.equal(sameMemberships([...a], [...b]), true);
  assert.equal(sameMemberships([...a], [{ departmentId: "a", type: "MEMBER", isPrimary: true }]), false);
  assert.equal(sameMemberships([...a], [{ departmentId: "a", type: "HEAD", isPrimary: true }, { departmentId: "b", type: "HEAD", isPrimary: false }]), false);
});

test("display order: primary first, then alphabetical", () => {
  const rows = [
    { isPrimary: false, department: { name: "Sales" } }, { isPrimary: true, department: { name: "Technology" } }, { isPrimary: false, department: { name: "Finance" } },
  ];
  assert.deepEqual(sortForDisplay(rows).map((r) => r.department.name), ["Technology", "Finance", "Sales"]);
});
