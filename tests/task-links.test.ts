import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canSplitTask, closesCircle, openSubtasksMessage } from "../lib/task-links";

test("a circle is found directly, through others, and an existing one does not hang the search", () => {
  const w = new Map([["a", ["b"]], ["b", ["c"]], ["x", ["y"]], ["y", ["x"]]]);
  assert.equal(closesCircle("c", "a", w), true);
  assert.equal(closesCircle("a", "a", w), true);
  assert.equal(closesCircle("a", "c", w), false);
  assert.equal(closesCircle("a", "x", w), false);
});

test("only an open task that is not itself a part can be split", () => {
  assert.equal(canSplitTask({ status: "TODO", parentId: null }), true);
  assert.equal(canSplitTask({ status: "DONE", parentId: null }), false);
  assert.equal(canSplitTask({ status: "TODO", parentId: "p" }), false);
  assert.match(openSubtasksMessage(1), /^1 smaller task is .* it first/);
});

test("links give nobody access: the task rules are unchanged and titles are hidden from people who cannot open the task", () => {
  const rules = readFileSync("lib/tasks.ts", "utf8");
  assert.doesNotMatch(rules, /parentId|waitsFor|dependsOn/);
  assert.match(readFileSync("lib/task-links-ui.tsx", "utf8"), /open \? <Link[^>]+>\{t\.title\}<\/Link> : <span className="muted">A task you cannot open/);
});
