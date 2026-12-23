import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// lib/services: business rules shared by the web and Discord. Behaviour is tested on PostgreSQL in tests/db/task-service.test.ts.

const read = (p: string) => readFileSync(p, "utf8");

test("services know nothing about the web or Discord", () => {
  for (const f of readdirSync("lib/services")) {
    const src = read(`lib/services/${f}`);
    assert.doesNotMatch(src, /from "next|FormData|redirect\(|revalidatePath|requireUser|"use server"|from "\.\.\/(auth|form-)/, f);
    // Only the service about Discord accounts themselves may talk to Discord.
    if (f !== "discord-link.ts") assert.doesNotMatch(src, /from "[^"]*discord/i, f);
  }
});

test("the task actions hold no rules: they read the form, call the service and redirect", () => {
  const act = read("app/tasks/actions.ts");
  assert.doesNotMatch(act, /\$transaction|db\.(task|taskEvent|taskComment|auditEvent|user)\b|canAccessTask|z\.object/);
  const names = [...act.matchAll(/export async function (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(names, ["createTask", "updateStatus", "acknowledgeTask", "reassignTask", "setReviewer", "sendForReview", "decideReview", "editTask", "addComment", "markAllNotificationsRead"]);
  for (const n of names.slice(1)) {
    assert.match(act.split(`export async function ${n}(`)[1].split("\n}\n")[0], /await requireUser\(\)/, n);
  }
  assert.match(act.split("async function createTaskBody(")[1], /await requireUser\(\)/);
});
