import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canCloseRisk, deliverableSteps, DELIVERABLE_STATUSES } from "../lib/project-delivery";
import { decideProjectStatus, projectEventText } from "../lib/projects";

const p = { ownerId: "o", createdById: "c", departmentId: "d", status: "ACTIVE", members: [{ userId: "m" }] };
const u = (id: string, head = false) => ({ id, memberships: [{ departmentId: "d", type: head ? "HEAD" : "MEMBER" }] });

test("deliverables: accepted is final, and every step has its own line in the history", () => {
  assert.deepEqual(DELIVERABLE_STATUSES.map((s) => deliverableSteps(s).map((x) => x.to)), [["DELIVERED", "DROPPED"], ["ACCEPTED", "PLANNED"], [], ["PLANNED"]]);
  for (const s of DELIVERABLE_STATUSES) for (const x of deliverableSteps(s)) assert.notEqual(projectEventText({ type: x.event }), x.event);
  assert.deepEqual(deliverableSteps("__proto__"), []);
});

test("completing waits for deliverables, but maintenance and projects without any are not affected", () => {
  assert.equal(decideProjectStatus(u("o"), p, "COMPLETED", 0).ok, true);
  const r = decideProjectStatus(u("o"), p, "COMPLETED", 0, 2);
  assert.equal(!r.ok && r.code, "OPEN_DELIVERABLES");
  assert.equal(decideProjectStatus(u("o"), { ...p, status: "MAINTENANCE" }, "COMPLETED", 0, 2).ok, true);
  assert.equal(decideProjectStatus(u("o"), p, "CANCELLED", 0, 2).ok, true);
});

test("a risk is closed by its owner or a manager, while the project is open", () => {
  assert.deepEqual([u("m"), u("o"), u("h", true), u("c")].map((x) => canCloseRisk(x, p, { ownerId: "m" })), [true, true, true, false]);
  assert.equal(canCloseRisk(u("m"), { ...p, status: "COMPLETED" }, { ownerId: "m" }), false);
});

test("every delivery action signs the person in through the service wrapper", () => {
  const src = readFileSync("app/projects/delivery-actions.ts", "utf8");
  assert.match(src, /const user = await requireUser\(\)/);
  for (const part of src.split("export async function ").slice(1)) assert.match(part.split("\n")[1], /^ {2}await run\(f,/);
  assert.doesNotMatch(src, /\bdb\b|\$transaction/);
});
