import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FormFailure, fail, issueField, runForm } from "../lib/form-action";
import { INITIAL_FORM_STATE } from "../lib/form-state";

test("runForm: a fail() becomes the form state, with its field", async () => {
  assert.deepEqual(await runForm(async () => fail("Title is required", "title")), { error: "Title is required", field: "title" });
  assert.deepEqual(await runForm(async () => fail("Nobody can approve this yet.")), { error: "Nobody can approve this yet.", field: null });
});

test("runForm: anything else (the redirect a successful action throws) passes through untouched", async () => {
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/tasks/1;307;" });
  await assert.rejects(runForm(async () => { throw redirect; }), (e) => e === redirect);
  assert.deepEqual(await runForm(async () => {}), INITIAL_FORM_STATE);
  assert.ok(new FormFailure("x") instanceof Error);
});

test("issueField: the first zod issue's top-level key, or null", () => {
  assert.equal(issueField([{ path: ["dueAt"] }, { path: ["title"] }]), "dueAt");
  assert.equal(issueField([{ path: [0] }]), null);
  assert.equal(issueField([]), null);
});

// UI-UX-AUDIT F1: what someone typed (up to 5000 characters) must not travel in the URL after an error.
test("the five core create forms use ActionForm and never echo typed values into a redirect", () => {
  const forms: [string, string, string][] = [
    ["app/tasks/actions.ts", "createTaskBody", "app/tasks/new/page.tsx"],
    ["app/leave/actions.ts", "submitLeaveBody", "app/leave/new/page.tsx"],
    ["app/leads/actions.ts", "createLeadBody", "app/leads/new/page.tsx"],
    ["app/expenses/actions.ts", "submitExpenseBody", "app/expenses/new/page.tsx"],
    ["app/purchases/actions.ts", "submitPurchaseBody", "app/purchases/new/page.tsx"],
  ];
  for (const [actions, body, page] of forms) {
    const src = readFileSync(actions, "utf8");
    const start = src.indexOf(`async function ${body}(`);
    assert.ok(start > 0, `${body} exists`);
    const next = src.indexOf("\nexport async function", start);
    const fn = src.slice(start, next < 0 ? undefined : next);
    assert.doesNotMatch(fn, /\bback\(/, `${body} must fail() instead of redirecting with the form values`);
    assert.doesNotMatch(fn, /\bkeep\b/, `${body} must not collect values for the URL`);
    const p = readFileSync(page, "utf8");
    assert.match(p, /<ActionForm action=\{/, `${page} uses ActionForm`);
    assert.doesNotMatch(p, /<form action=/, `${page} has no plain server-action form left`);
  }
});

test("Field wires the hint and the error to its control for screen readers", () => {
  const src = readFileSync("lib/field.tsx", "utf8");
  assert.match(src, /"aria-describedby": describedBy/);
  assert.match(src, /"aria-invalid": message \? true/);
  assert.match(src, /data-error-for=\{name\}/);
  assert.match(readFileSync("lib/ui.tsx", "utf8"), /export \{ Field \} from "\.\/field";/);
});
