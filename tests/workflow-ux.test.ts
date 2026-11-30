import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RETURN_PATHS, returnPath } from "../lib/return-to";
import { navGroups, type NavCounts } from "../lib/nav";
import { meetingItems } from "../lib/my-work";

// UI/UX Phase 6 (docs/UI-UX-AUDIT.md §8, B1-B5): inline actions on lists, one approvals queue, Home ordered by urgency.

const read = (p: string) => readFileSync(p, "utf8");
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

test("returnTo: only the fixed list pages are honoured; anything else falls back to the record (no open redirect)", () => {
  for (const p of RETURN_PATHS) assert.equal(returnPath(fd({ returnTo: p }), "/leave/1"), p);
  for (const bad of ["", "https://evil.example", "//evil.example", "/approvals?x=1", "/approvals/../admin", " /approvals", "/APPROVALS", "javascript:alert(1)"]) {
    assert.equal(returnPath(fd({ returnTo: bad }), "/leave/1"), "/leave/1", JSON.stringify(bad));
  }
  assert.equal(returnPath(new FormData(), "/x"), "/x", "missing field");
});

test("each inline action reads its redirect through returnPath, never from the form directly", () => {
  for (const [file, fn] of [
    ["app/handovers/actions.ts", "actOnHandover"], ["app/leave/actions.ts", "actOnLeave"], ["app/expenses/actions.ts", "actOnExpense"],
    ["app/purchases/actions.ts", "actOnPurchase"], ["app/meetings/actions.ts", "completeMeeting"], ["app/meetings/actions.ts", "markMeetingMissed"],
    ["app/meetings/actions.ts", "cancelMeeting"],
  ] as const) {
    const src = read(file);
    const body = src.slice(src.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 400), /path = returnPath\(formData, /, `${fn} uses returnPath`);
    assert.doesNotMatch(src, /formData\.get\("returnTo"\)/, `${file} never reads returnTo itself`);
  }
});

const none: NavCounts = { unread: 0, awaitingHandovers: 0, openCaseItems: 0, assignedService: 0, renewalsAttention: 0, openIncidents: 0, pulseReview: 0, ownDocs: 0, ownSalary: 0, meetingsNeedOutcome: 0 };
const viewer = { id: "u1", systemRole: "MEMBER", memberships: [] };
const approvals = (n: NavCounts) => navGroups(viewer, false, n).flatMap((g) => g.items).find((i) => i.href === "/approvals");

test("B3: the Approvals link is shown only to someone with a decision queue, with the waiting count", () => {
  assert.equal(approvals(none), undefined, "no queues, no link");
  assert.equal(approvals({ ...none, decisions: 0 })?.count, 0, "an approver with nothing waiting still has the link");
  assert.equal(approvals({ ...none, decisions: 4 })?.count, 4);
});

test("B3: /approvals lists with each module's own filter, and posts to the module's own actions", () => {
  const page = read("app/approvals/page.tsx");
  for (const s of ["leaveReviewWhere(user)", 'expenseWhere(user, "review")', 'expenseWhere(user, "pay")', 'purchaseWhere(user, "review")', 'purchaseWhere(user, "order")', "loadQueueCounts(user)"]) {
    assert.ok(page.includes(s), s);
  }
  for (const a of ["actOnLeave", "actOnExpense", "actOnPurchase"]) assert.match(page, new RegExp(`form action=\\{${a}\\}`), a);
  assert.match(page, /name="returnTo" value="\/approvals"/);
  // Reject always asks for a reason; paying and ordering need more than a click, so they open the record.
  assert.equal((page.match(/<ReasonSubmit label="Reject"/g) ?? []).length, 4, "leave, leave extension, expense, purchase");
  assert.doesNotMatch(page, /value="pay"|value="order"|"pay"\)\}|"order"\)\}/);
  // The Shell badge, Home and this page share one cached loader.
  assert.match(read("lib/shell.tsx"), /loadQueueCounts\(user\)/);
  assert.match(read("app/page.tsx"), /loadQueueCounts\(user\)/);
  assert.match(read("lib/approvals-server.ts"), /requestCache\(/);
});

test("B2: inline handover buttons are drawn only for what the viewer may do, from the same rule as the detail page", () => {
  const page = read("app/handovers/page.tsx");
  assert.match(page, /availableActions\(h, user\.id\)/);
  assert.match(page, /value="accept"/);
  assert.match(page, /value="request_clarification"/);
  assert.match(page, /<ReasonSubmit/, "clarification asks for the question in a dialog");
  assert.match(page, /name="returnTo" value="\/handovers"/);
});

test("B4: an ended meeting the viewer organised carries its id so Home can offer the outcome; others do not", () => {
  const now = new Date("2026-11-12T10:00:00Z");
  const mk = (o: Partial<Parameters<typeof meetingItems>[0][number]>) => ({ id: "m1", title: "Kick-off", status: "SCHEDULED", startsAt: new Date("2026-11-12T04:00Z"), endsAt: new Date("2026-11-12T05:00Z"), organizerId: "org", myResponse: null, ...o });
  assert.equal(meetingItems([mk({})], "org", now)[0].meetingId, "m1");
  const invited = meetingItems([mk({ startsAt: new Date("2026-11-13T04:00Z"), endsAt: new Date("2026-11-13T05:00Z"), myResponse: "PENDING" })], "u2", now);
  assert.equal(invited.length, 1);
  assert.equal(invited[0].meetingId, undefined, "an invitation is answered on the meeting, not closed from Home");
  const ui = read("lib/home-ui.tsx");
  for (const a of ["completeMeeting", "markMeetingMissed", "cancelMeeting"]) assert.match(ui, new RegExp(`form action=\\{${a}\\}`), a);
  assert.match(ui, /name="returnTo" value="\/"/);
});

test("B5: Home is ordered by urgency and the two project tiles say which scope they count", () => {
  const page = read("app/page.tsx");
  const at = (s: string) => { const i = page.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("<MyWorkSection") < at('aria-labelledby="decide"'), "decisions right after My work");
  assert.ok(at('aria-labelledby="decide"') < at("<RoleBlocks"));
  assert.ok(at("<RoleBlocks") < at('aria-labelledby="dept-h"'));
  assert.ok(at('aria-labelledby="dept-h"') < at('label="Open tasks"'));
  assert.ok(at('label="Open tasks"') < at('aria-labelledby="pulse-h"'), "Pulse sits in the lower area");
  assert.ok(at('aria-labelledby="pulse-h"') < at('aria-labelledby="hol"') && at('aria-labelledby="hol"') < at('aria-labelledby="act"'));
  assert.match(page, /note="Visible to you"/);
  assert.match(page, /Company-wide/);
  assert.match(page, /<Flash /, "inline actions on Home report back here");
});

test("B1: the deal page names the next step's owner with one primary button", () => {
  const page = read("app/deals/[id]/page.tsx");
  assert.match(page, /className="card next-action"/);
  assert.match(page, /Next step · /);
  assert.match(page, /<Link className="btn" href=\{next\.href\}>/);
  assert.match(read("app/globals.css"), /\.card\.next-action \{ position: sticky;/);
});
