import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEPT, isHeadOf, isMemberOf } from "../lib/dept-rules";
import { isHrHead } from "../lib/leave";
import { isDocHrHead } from "../lib/documents";
import { isFinanceHead } from "../lib/expenses";
import { isTechHead, isTechMember } from "../lib/assets";
import { isSalesHead, isSalesMember } from "../lib/leads";
import { isOperationsHead } from "../lib/vendors";
import { isManagementHead } from "../lib/hub";
import { canManageCases } from "../lib/checklists";
import { canViewPipelineSummary } from "../lib/pipeline";

const u = (slug: string | null, type: "HEAD" | "MEMBER") => ({ id: "x", systemRole: "USER", memberships: [{ departmentId: "d", type, department: slug === null ? null : { slug } }] });

test("slugs are the seeded department slugs", () => {
  const boot = readFileSync(join(process.cwd(), "scripts/bootstrap.mjs"), "utf8");
  for (const name of ["Management", "Technology", "Human Resources", "Sales & Marketing", "Operations", "Finance & Administration"]) assert.ok(boot.includes(name), name);
  assert.deepEqual(Object.values(DEPT).sort(), ["finance-and-administration", "human-resources", "management", "operations", "sales-and-marketing", "technology"]);
});

test("isHeadOf / isMemberOf: slug and type both count, an unloaded department never matches", () => {
  assert.ok(isHeadOf(u("technology", "HEAD"), "technology"));
  assert.ok(!isHeadOf(u("technology", "MEMBER"), "technology"));
  assert.ok(!isHeadOf(u("operations", "HEAD"), "technology"));
  assert.ok(isMemberOf(u("technology", "MEMBER"), "technology") && isMemberOf(u("technology", "HEAD"), "technology"));
  assert.ok(!isMemberOf(u(null, "HEAD"), "technology") && !isHeadOf(u(null, "HEAD"), "technology"));
  assert.ok(!isMemberOf({ memberships: [] }, "technology"));
});

test("every module predicate behaves exactly as before (head vs member, right department only)", () => {
  const table: [string, (v: ReturnType<typeof u>) => boolean, string, boolean][] = [
    ["isHrHead", isHrHead, DEPT.HR, true], ["isDocHrHead", isDocHrHead, DEPT.HR, true], ["isFinanceHead", isFinanceHead, DEPT.FINANCE, true],
    ["isTechHead", isTechHead, DEPT.TECHNOLOGY, true], ["isSalesHead", isSalesHead, DEPT.SALES, true], ["isOperationsHead", isOperationsHead, DEPT.OPERATIONS, true],
    ["isManagementHead", isManagementHead, DEPT.MANAGEMENT, true], ["canManageCases", canManageCases, DEPT.HR, true],
    ["isTechMember", isTechMember, DEPT.TECHNOLOGY, false], ["isSalesMember", isSalesMember, DEPT.SALES, false],
  ];
  for (const [name, fn, slug, headOnly] of table) {
    assert.ok(fn(u(slug, "HEAD")), `${name} head`);
    assert.equal(fn(u(slug, "MEMBER")), !headOnly, `${name} member`);
    for (const other of Object.values(DEPT).filter((s) => s !== slug)) assert.ok(!fn(u(other, "HEAD")), `${name} wrong dept ${other}`);
    assert.ok(!fn(u(null, "HEAD")), `${name} unloaded dept`);
  }
  assert.ok(canViewPipelineSummary(u(DEPT.SALES, "HEAD")) && canViewPipelineSummary(u(DEPT.MANAGEMENT, "HEAD")));
  assert.ok(!canViewPipelineSummary(u(DEPT.SALES, "MEMBER")) && !canViewPipelineSummary(u(DEPT.HR, "HEAD")));
});

test("no module re-implements a department rule inline (only lib/dept-rules.ts does)", () => {
  for (const f of readdirSync(join(process.cwd(), "lib")).filter((x) => /\.tsx?$/.test(x) && x !== "dept-rules.ts")) {
    const src = readFileSync(join(process.cwd(), "lib", f), "utf8");
    assert.doesNotMatch(src, /department\?\.slug\s*===/, `${f} compares a department slug inline; use isHeadOf / isMemberOf`);
  }
});

test("dept-rules imports nothing, so it can never join an import cycle", () => {
  assert.doesNotMatch(readFileSync(join(process.cwd(), "lib/dept-rules.ts"), "utf8"), /^import /m);
});
