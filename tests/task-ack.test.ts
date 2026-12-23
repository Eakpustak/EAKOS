import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ackNotifyIds, ackOnAssign, ackPending, ackPendingWhere, canAcknowledge } from "../lib/task-ack";
import { taskItems } from "../lib/my-work";

const read = (p: string) => readFileSync(p, "utf8");
const t = { ackRequired: true, acknowledgedAt: null, status: "TODO", assigneeId: "asha" };

test("asked only when someone else gave the task", () => {
  assert.deepEqual(ackOnAssign("head", "asha"), { ackRequired: true, acknowledgedAt: null });
  assert.deepEqual(ackOnAssign("asha", "asha"), { ackRequired: false, acknowledgedAt: null });
});

test("pending until confirmed, only while the task is open, never for older tasks", () => {
  for (const status of ["TODO", "IN_PROGRESS", "BLOCKED"]) assert.equal(ackPending({ ...t, status }), true, status);
  for (const status of ["DONE", "CANCELLED"]) assert.equal(ackPending({ ...t, status }), false, status);
  assert.equal(ackPending({ ...t, acknowledgedAt: new Date() }), false);
  assert.equal(ackPending({ ...t, ackRequired: false }), false);
  assert.deepEqual(ackPendingWhere, { ackRequired: true, acknowledgedAt: null, status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] } });
});

test("only the owner can confirm: not the creator, not a head", () => {
  assert.equal(canAcknowledge("asha", t), true);
  assert.equal(canAcknowledge("head", t), false);
});

test("the creator and the last assigner are told once each, never the person confirming", () => {
  assert.deepEqual(ackNotifyIds("asha", "ravi", null), ["ravi"]);
  assert.deepEqual(ackNotifyIds("asha", "ravi", "head"), ["ravi", "head"]);
  assert.deepEqual(ackNotifyIds("asha", "ravi", "ravi"), ["ravi"]);
  assert.deepEqual(ackNotifyIds("asha", "asha", "head"), ["head"]);
});

test("every place that gives a task an owner records whether it must be confirmed", () => {
  for (const f of ["app/tasks/actions.ts", "app/leads/actions.ts", "app/projects/actions.ts", "lib/task-schedules-server.ts"]) {
    const src = read(f);
    for (const part of src.split("tx.task.create(").slice(1)) assert.match(part.slice(0, 500), /\.\.\.ackOnAssign\(/, f);
  }
  assert.match(read("app/tasks/actions.ts"), /data: \{ assigneeId: assignee\.id, \.\.\.ackOnAssign\(user\.id, assignee\.id\) \}/, "reassigning asks again");
});

test("acknowledge is guarded on the owner and on not being confirmed yet, and is recorded", () => {
  const src = read("app/tasks/actions.ts");
  const a = src.slice(src.indexOf("export async function acknowledgeTask"), src.indexOf("export async function reassignTask"));
  assert.match(a, /updateMany\(\{ where: \{ id: task\.id, assigneeId: user\.id, \.\.\.ackPendingWhere \}/);
  assert.match(a, /res\.count !== 1/);
  assert.match(a, /type: "acknowledged"/);
  assert.match(a, /action: "task\.acknowledge"/);
});

test("My work says a new task needs confirming", () => {
  const row = { id: "1", title: "Call", status: "TODO", dueAt: null, updatedAt: new Date(0) };
  assert.equal(taskItems([{ ...row, ackPending: true }], "2026-12-23")[0].detail, "New: confirm you have seen it");
  assert.equal(taskItems([row], "2026-12-23")[0].detail, "To do");
});

test("the migration only adds: old tasks are neither asked about nor marked as confirmed", () => {
  const sql = read("prisma/migrations/20270105000000_task_acknowledge/migration.sql");
  assert.doesNotMatch(sql, /\b(DROP|DELETE|UPDATE)\b/i);
  assert.match(sql, /"ackRequired" BOOLEAN NOT NULL DEFAULT false/);
});
