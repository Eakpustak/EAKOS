import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BLOCKER_REASON_MAX, blockedFor, blockerEventText, blockerItems, currentProjectBlocker, decideProjectBlocker, parseBlockerReason, taskBlockedReason,
} from "../lib/blockers";
import { projectEventText } from "../lib/projects";
import { taskItems, myWork } from "../lib/my-work";

const read = (p: string) => readFileSync(p, "utf8");
const d = (s: string) => new Date(s);
const OWNER = { id: "owner", memberships: [{ departmentId: "tech", type: "MEMBER" }] };
const HEAD = { id: "head", memberships: [{ departmentId: "tech", type: "HEAD" }] };
const SALES = { id: "sales", memberships: [{ departmentId: "sales", type: "HEAD" }] };
const project = (status = "ACTIVE") => ({ ownerId: "owner", createdById: "owner", departmentId: "tech", status, members: [] });

test("reason: required, trimmed, blanks collapsed, bounded", () => {
  assert.deepEqual(parseBlockerReason("  waiting   for\n the client  "), { ok: true, reason: "waiting for the client" });
  for (const bad of [undefined, null, 5, "", "   ", "\n\t"]) assert.equal(parseBlockerReason(bad).ok, false, String(bad));
  assert.equal(parseBlockerReason("no").ok, false);
  assert.equal(parseBlockerReason("a".repeat(BLOCKER_REASON_MAX)).ok, true);
  assert.equal(parseBlockerReason("a".repeat(BLOCKER_REASON_MAX + 1)).ok, false);
});

test("task: the reason counts only while blocked, and only from the event that blocked it", () => {
  assert.equal(taskBlockedReason("BLOCKED", { from: "TODO", to: "BLOCKED", reason: "need API key" }), "need API key");
  assert.equal(taskBlockedReason("IN_PROGRESS", { from: "BLOCKED", to: "IN_PROGRESS", reason: "old" }), null, "no longer blocked");
  assert.equal(taskBlockedReason("IN_PROGRESS", { to: "BLOCKED", reason: "stale" }), null, "status is not blocked now");
  assert.equal(taskBlockedReason("BLOCKED", { from: "TODO", to: "BLOCKED" }), null, "blocked before reasons were required");
  assert.equal(taskBlockedReason("BLOCKED", { from: "BLOCKED", to: "DONE", reason: "x" }), null, "the latest event is not the blocking one");
  assert.equal(taskBlockedReason("BLOCKED", { to: "BLOCKED", reason: "   " }), null);
  for (const odd of [null, undefined, "str", 7, []]) assert.equal(taskBlockedReason("BLOCKED", odd), null);
});

test("project blocker: the newest of set / cleared decides, in any row order", () => {
  const set = (at: string, note: string | null = "waiting for hosting") => ({ type: "blocker", note, createdAt: d(at), actorName: "Asha" });
  const clr = (at: string) => ({ type: "blocker_cleared", note: null, createdAt: d(at) });
  const status = (at: string) => ({ type: "status", note: "x", createdAt: d(at) });
  assert.equal(currentProjectBlocker([]), null);
  assert.equal(currentProjectBlocker([status("2026-11-01")]), null);
  assert.deepEqual(currentProjectBlocker([set("2026-11-02")]), { reason: "waiting for hosting", since: d("2026-11-02"), by: "Asha" });
  assert.equal(currentProjectBlocker([set("2026-11-02"), clr("2026-11-03")]), null);
  assert.equal(currentProjectBlocker([clr("2026-11-03"), set("2026-11-02")]), null, "order of the rows does not matter");
  assert.equal(currentProjectBlocker([set("2026-11-02"), clr("2026-11-03"), set("2026-11-04", "new reason")])?.reason, "new reason");
  assert.equal(currentProjectBlocker([set("2026-11-02"), status("2026-11-05")])?.reason, "waiting for hosting", "a status change does not clear it");
  assert.equal(currentProjectBlocker([set("2026-11-02", null)])?.reason, "No reason recorded");
});

test("project blocker: only the owner or the department head, only while delivery is open", () => {
  const none = null;
  assert.equal(decideProjectBlocker(OWNER, project(), "set", "waiting for hosting", none).ok, true);
  assert.equal(decideProjectBlocker(HEAD, project(), "set", "waiting for hosting", none).ok, true);
  const other = decideProjectBlocker({ id: "x", memberships: [{ departmentId: "tech", type: "MEMBER" }] }, project(), "set", "waiting for hosting", none);
  assert.deepEqual(other.ok ? null : other.code, "FORBIDDEN");
  const sales = decideProjectBlocker(SALES, project(), "set", "waiting for hosting", none);
  assert.deepEqual(sales.ok ? null : sales.code, "FORBIDDEN", "Sales reads the note, it does not write it");
  for (const s of ["PLANNING", "ACTIVE", "ON_HOLD"]) assert.equal(decideProjectBlocker(OWNER, project(s), "set", "waiting for hosting", none).ok, true, s);
  for (const s of ["COMPLETED", "MAINTENANCE", "CANCELLED"]) {
    const r = decideProjectBlocker(OWNER, project(s), "set", "waiting for hosting", none);
    assert.deepEqual(r.ok ? null : r.code, "CLOSED", s);
  }
});

test("project blocker: setting needs a reason; clearing needs a blocker and no reason", () => {
  const cur = { reason: "x", since: d("2026-11-01"), by: null };
  const noReason = decideProjectBlocker(OWNER, project(), "set", "  ", null);
  assert.deepEqual(noReason.ok ? null : noReason.code, "REASON");
  const set = decideProjectBlocker(OWNER, project(), "set", "  waiting  for hosting ", cur);
  assert.deepEqual(set, { ok: true, type: "blocker", note: "waiting for hosting" }, "setting again replaces the reason");
  assert.deepEqual(decideProjectBlocker(OWNER, project(), "clear", "ignored", cur), { ok: true, type: "blocker_cleared", note: null });
  const nothing = decideProjectBlocker(OWNER, project(), "clear", "", null);
  assert.deepEqual(nothing.ok ? null : nothing.code, "NOT_BLOCKED");
});

test("history text: both event types read well on the project and deal timelines", () => {
  assert.equal(blockerEventText("blocker"), "Blocked");
  assert.equal(blockerEventText("blocker_cleared"), "Blocker cleared");
  assert.equal(blockerEventText("status"), null);
  assert.equal(projectEventText({ type: "blocker" }), "Blocked");
  assert.equal(projectEventText({ type: "blocker_cleared" }), "Blocker cleared");
});

test("My Work: a blocked task shows its reason; a blocked deal links to the Delivery tab and sorts after dated work", () => {
  const t = (id: string, status: string, reason: string | null, due: string | null) => ({ id, title: id, status, dueAt: due ? d(`${due}T00:00:00Z`) : null, updatedAt: d("2026-11-01"), blockedReason: reason });
  const items = taskItems([t("a", "BLOCKED", "need API key", null), t("b", "BLOCKED", null, null), t("c", "TODO", "ignored", null)], "2026-11-11");
  assert.deepEqual(items.map((i) => i.detail), ["Blocked: need API key", "Blocked", "To do"]);

  const now = d("2026-11-11T10:00:00Z");
  const deal = blockerItems([{ leadId: "l/1", projectId: "p1", organizationName: "Acme", reason: "waiting for hosting", since: d("2026-11-08T10:00:00Z") }], now);
  assert.equal(deal.length, 1);
  assert.equal(deal[0].href, "/deals/l%2F1?tab=delivery");
  assert.equal(deal[0].kind, "blocker");
  assert.match(deal[0].detail, /blocked for 3 days: waiting for hosting/);
  assert.equal(deal[0].overdue, false);
  const sorted = myWork([deal, taskItems([t("late", "TODO", null, "2026-11-01")], "2026-11-11")], "2026-11-11");
  assert.deepEqual(sorted.map((i) => i.key), ["tk-late", "bl-p1"]);
});

test("blockedFor: today, 1 day, n days", () => {
  const now = d("2026-11-11T10:00:00Z");
  assert.equal(blockedFor(d("2026-11-11T01:00:00Z"), now), " today");
  assert.equal(blockedFor(d("2026-11-10T09:00:00Z"), now), " for 1 day");
  assert.equal(blockedFor(d("2026-11-01T10:00:00Z"), now), " for 10 days");
});

test("wiring: the task action requires the reason, the project action uses the rule and audits, and nothing leaks into notifications", () => {
  const task = read("app/tasks/actions.ts");
  assert.match(task, /status\.data === "BLOCKED"[\s\S]{0,200}parseBlockerReason\(formData\.get\("reason"\)\)/);
  assert.match(task, /A blocked task needs a reason/);
  assert.match(task, /detail: reason \? \{ from: task\.status, to: status\.data, reason \}/);
  assert.doesNotMatch(task, /title: `[^`]*reason/, "the reason never goes into a notification title");

  const proj = read("app/projects/actions.ts");
  const block = proj.slice(proj.indexOf("async function writeBlocker"), proj.indexOf("// ---- owner (V3 slice 4.4)"));
  assert.match(block, /loadManageable\(id\)/);
  assert.match(block, /decideProjectBlocker\(user, project, action, formData\.get\("reason"\), currentProjectBlocker\(events\)\)/);
  assert.match(block, /db\.\$transaction/);
  assert.match(block, /auditEvent\.create/);
  assert.doesNotMatch(block, /notification\.create/);
  assert.match(block, /export async function setProjectBlocker[\s\S]*export async function clearProjectBlocker/);

  const sales = read("lib/my-work-server.ts");
  assert.match(sales, /ownerId: viewer\.id, stage: "DELIVERY"/, "only the viewer's own deals in delivery");
  assert.match(sales, /where: \{ type: \{ in: \["blocker", "blocker_cleared"\] \} \}[\s\S]{0,80}take: 1/, "reads one blocker line, not the project");
  assert.doesNotMatch(sales, /\.(create|update|updateMany|delete|upsert)\(/);

  const pure = read("lib/blockers.ts");
  for (const bad of ["./db", "next/", "@prisma/client", "Date.now", "new Date(", "./auth"]) assert.ok(!pure.includes(bad), bad);
});

test("deal Delivery tab: blocked tasks are cut by the viewer's own task rules; the project note is read from all the deal's projects", () => {
  const page = read("app/deals/[id]/page.tsx");
  assert.match(page, /status: "BLOCKED" \}[\s\S]{0,200}visibleTaskWhere\(user\)/);
  const srv = read("lib/deal-page-server.ts");
  assert.match(srv, /projectsAll\.flatMap\(\(p\) => \{\s*if \(!isProjectOpen\(p\.status\)\) return \[\];/);
  assert.match(srv, /projectName: projects\.some\(\(x\) => x\.id === p\.id\) \? p\.name : null/, "name only for those who may open the project");
});
