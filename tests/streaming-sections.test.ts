import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decideWithdrawExtension, isWithdrawn, WITHDRAWN_NOTE } from "../lib/leave-change";

// UI/UX Phase 9 (docs/UI-UX-AUDIT.md): the streaming left over from Phase 7b, and withdrawing a leave extension.

const read = (p: string) => readFileSync(p, "utf8");
const between = (s: string, a: string, b?: string) => { const i = s.indexOf(a); assert.ok(i >= 0, a); return s.slice(i, b ? s.indexOf(b, i) : undefined); };

test("P3: the slow reads are outside the page body, behind Suspense", () => {
  const hr = between(read("app/hr/page.tsx"), "export default", "async function PeopleTiles");
  assert.doesNotMatch(hr, /holiday\.findMany|peopleCase\.findMany/);
  assert.match(hr, /<Suspense[^\n]*<PeopleTiles/);

  const dept = between(read("app/department/page.tsx"), "export default", "type Work =");
  assert.doesNotMatch(dept, /groupBy|await workP/);
  assert.match(dept, /<Suspense[^\n]*<WorkTiles work=\{workP\}/);
  assert.match(dept, /<Suspense[^\n]*<WorkSections work=\{workP\}/);
  assert.ok(dept.indexOf("headIds.length === 0") < dept.indexOf("loadWork("), "access is checked before anything is loaded");

  const pipe = between(read("app/pipeline/page.tsx"), "export default", "type InsightProps");
  assert.doesNotMatch(pipe, /await insightsP/);
  assert.ok(pipe.indexOf('"sales.pipeline.read"') < pipe.indexOf("loadPipelineInsights("), "access is checked before anything is loaded");
  assert.equal(pipe.match(/insights=\{insightsP\}/g)?.length, 2, "one read shared by both sections");

  const deal = read("app/deals/[id]/page.tsx");
  assert.match(deal, /\{access\.lead && <Suspense[^\n]*<MeetingsCard/);
  assert.match(deal, /<Suspense key=\{tab\}/);
});

test("section skeletons are hidden from assistive tech", () => {
  assert.equal(read("lib/section-skeleton.tsx").match(/aria-hidden="true"/g)?.length, 2);
});

test("withdraw: only the requester, only an extension that is still waiting", () => {
  const l = { requesterId: "me" };
  const c = { status: "PENDING", kind: "EXTEND", decidedById: null };
  const code = (r: ReturnType<typeof decideWithdrawExtension>) => (r.ok ? "OK" : r.code);
  assert.equal(code(decideWithdrawExtension({ id: "me" }, l, c)), "OK");
  assert.equal(code(decideWithdrawExtension({ id: "head" }, l, c)), "FORBIDDEN");
  assert.equal(code(decideWithdrawExtension({ id: "me" }, l, { ...c, status: "APPROVED", decidedById: "head" })), "INVALID_STATE");
  assert.equal(code(decideWithdrawExtension({ id: "me" }, l, { ...c, status: "REJECTED", decidedById: "head" })), "INVALID_STATE");
  assert.equal(code(decideWithdrawExtension({ id: "me" }, l, { ...c, status: "REJECTED", decidedById: "me" })), "ALREADY_DONE");
  assert.equal(code(decideWithdrawExtension({ id: "me" }, l, { ...c, kind: "SHORTEN", status: "APPLIED" })), "INVALID_STATE");
});

test("withdrawn is told apart from rejected by who closed it", () => {
  const l = { requesterId: "me" };
  assert.equal(isWithdrawn(l, { status: "REJECTED", decidedById: "me" }), true);
  assert.equal(isWithdrawn(l, { status: "REJECTED", decidedById: "head" }), false);
  assert.equal(isWithdrawn(l, { status: "PENDING", decidedById: null }), false);
});

test("withdraw action: guarded on PENDING, audited, tells the approvers, never touches the leave dates", () => {
  const a = between(read("app/leave/actions.ts"), "export async function withdrawLeaveExtension", "\n}\n");
  assert.match(a, /updateMany\(\{ where: \{ id: c\.id, status: "PENDING" \}/);
  assert.match(a, /res\.count !== 1/);
  // LeaveChange_reject_chk: a REJECTED change needs a note. Every write that closes one must set it.
  assert.match(a, /decisionNote: WITHDRAWN_NOTE/);
  assert.ok(WITHDRAWN_NOTE.length > 0);
  assert.match(a, /leave\.extension\.withdraw/);
  assert.match(a, /CHANGE_NOTIFY\.extensionWithdrawn/);
  assert.doesNotMatch(a, /leaveRequest\.update/);
  assert.match(read("app/leave/[id]/page.tsx"), /mine && pendingChange && \([\s\S]*?withdrawLeaveExtension[\s\S]*?ConfirmSubmit/);
});
