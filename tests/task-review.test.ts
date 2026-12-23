import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDecideReview, canSendForReview, canSetReviewer, latestReviewNote, mayBeReviewer, pickableStatuses } from "../lib/task-review";
import { reviewItems, taskItems } from "../lib/my-work";
import { STATUSES } from "../lib/tasks";

const t = { creatorId: "c", assigneeId: "o", departmentId: "d", reviewerId: "c" as string | null, status: "IN_PROGRESS" };
const p = (id: string, type = "EMPLOYEE", departmentId = "d") => ({ id, status: "ACTIVE", memberships: [{ departmentId, type }] });

test("a reviewer is the creator or a head of the department, active, and never the owner", () => {
  assert.equal(mayBeReviewer(p("c"), t), true);
  assert.equal(mayBeReviewer(p("h", "HEAD"), t), true);
  assert.equal(mayBeReviewer(p("o", "HEAD"), t), false, "a head who owns the task");
  assert.equal(mayBeReviewer(p("x"), t), false, "a colleague cannot open the task");
  assert.equal(mayBeReviewer(p("h", "HEAD", "other"), t), false);
  assert.equal(mayBeReviewer({ ...p("c"), status: "DEACTIVATED" }, t), false);
  assert.equal(mayBeReviewer(p("o"), { ...t, creatorId: "o" }), false, "own task, own work");
});

test("who sends, decides and chooses", () => {
  assert.equal(canSendForReview("o", t), true);
  assert.equal(canSendForReview("c", t), false);
  assert.equal(canSendForReview("o", { ...t, reviewerId: null }), false);
  assert.equal(canSendForReview("o", { ...t, status: "DONE" }), false);
  const waiting = { ...t, status: "IN_REVIEW" };
  assert.deepEqual([p("c"), p("h", "HEAD"), p("o", "HEAD"), p("x")].map((x) => canDecideReview(x, waiting)), [true, true, false, false]);
  assert.equal(canDecideReview(p("c"), t), false, "nothing was sent");
  assert.equal(canSetReviewer(p("o"), t), false);
  assert.equal(canSetReviewer(p("c"), { ...t, status: "DONE" }), false);
});

test("the status list never offers a way around the review", () => {
  assert.deepEqual(pickableStatuses(STATUSES, t), ["TODO", "IN_PROGRESS", "BLOCKED", "CANCELLED"]);
  assert.deepEqual(pickableStatuses(STATUSES, { ...t, reviewerId: null }), ["TODO", "IN_PROGRESS", "BLOCKED", "DONE", "CANCELLED"]);
  assert.ok(pickableStatuses(STATUSES, { ...t, status: "IN_REVIEW" }).includes("IN_REVIEW"), "the current status is always listed");
});

test("notes and My Work", () => {
  assert.equal(latestReviewNote([{ type: "status", detail: null }, { type: "review_requested", detail: { note: "new" } }, { type: "review_requested", detail: { note: "old" } }], "review_requested"), "new");
  assert.equal(latestReviewNote([{ type: "review_requested", detail: 7 }], "review_requested"), null);
  const at = new Date();
  assert.equal(taskItems([{ id: "a", title: "A", status: "IN_REVIEW", dueAt: null, updatedAt: at }], "2027-01-01")[0].detail, "Waiting for review");
  assert.deepEqual(reviewItems([{ id: "a", title: "A", updatedAt: at }]).map((i) => [i.key, i.href]), [["rv-a", "/tasks/a"]]);
});

test("no list of open statuses is written out by hand: a new status would be forgotten there", () => {
  for (const f of ["app/projects/[id]/page.tsx", "app/deals/[id]/page.tsx", "app/reports/page.tsx", "app/timesheets/page.tsx", "app/admin/users/actions.ts", "lib/offboarding-server.ts", "lib/reports.ts", "lib/my-work.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /"TODO", "IN_PROGRESS"|"TODO" \|\|/, f);
  }
  const off = readFileSync("app/admin/users/actions.ts", "utf8");
  assert.ok(off.indexOf("releaseReviews(tx, admin.id, to,") < off.indexOf("data: { assigneeId: to }"), "the reviewer is cleared before that person becomes the owner");
});
