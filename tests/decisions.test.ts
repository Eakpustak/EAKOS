import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDecideFor, mayReadDecision } from "../lib/decisions";

const u = (id: string, type: string, slug = "operations", systemRole = "MEMBER") => ({ id, systemRole, memberships: [{ departmentId: slug, type, department: { slug } }] });
const project = { id: "p", ownerId: "owner", createdById: "maker", departmentId: "operations", status: "ACTIVE", members: [{ userId: "member" }] };

test("who may record a decision, and who may read it", () => {
  assert.deepEqual([u("a", "HEAD", "management"), u("a", "HEAD"), u("a", "MEMBER"), u("a", "MEMBER", "operations", "ADMIN")].map((x) => canDecideFor(x, { scope: "COMPANY" })), [true, false, false, true]);
  const dept = { scope: "DEPARTMENT" as const, departmentId: "operations" };
  assert.deepEqual([u("a", "HEAD"), u("a", "MEMBER"), u("a", "HEAD", "sales"), u("a", "MEMBER", "sales", "ADMIN")].map((x) => canDecideFor(x, dept)), [true, false, false, false]);
  assert.deepEqual([u("a", "MEMBER"), u("a", "MEMBER", "sales", "ADMIN")].map((x) => mayReadDecision(x, dept)), [true, false], "being an administrator opens nothing");
  const pr = { scope: "PROJECT" as const, project };
  assert.deepEqual([u("owner", "MEMBER"), u("member", "MEMBER"), u("x", "HEAD")].map((x) => canDecideFor(x, pr)), [true, false, true]);
  assert.deepEqual([u("member", "MEMBER"), u("x", "MEMBER")].map((x) => mayReadDecision(x, pr)), [true, false]);
});

test("there is no way to edit or delete a decision", () => {
  for (const f of ["lib/services/decisions.ts", "app/decisions/actions.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /decision\.(update|updateMany|delete|deleteMany|upsert)\(/, f);
});
