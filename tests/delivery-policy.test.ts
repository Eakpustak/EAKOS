import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterSend, classifyNotification, deliveryDelayMs, deliveryText, MAX_DELIVERY_ATTEMPTS, PRIVATE_NOTICE } from "../lib/delivery-policy";

const now = new Date("2027-01-07T00:00:00Z");

test("HR, pay and money are confidential, account security never leaves, and an unknown type is confidential", () => {
  for (const t of ["leave.submitted", "leave.approved", "payslip.published", "document.added", "review.shared", "case.assigned", "expense.to_pay", "purchase.to_order", "sales-invoice.overdue", "escalation.leave.l1", "brand-new.thing", "", "constructor", "__proto__.x"]) {
    assert.equal(classifyNotification(t), "CONFIDENTIAL", t);
  }
  for (const t of ["account.password_reset", "account.two_step_off", "account.signed_out", "account.anything"]) assert.equal(classifyNotification(t), "NEVER", t);
  assert.equal(classifyNotification("task.assigned"), "PERSONAL");
  assert.equal(classifyNotification("content.published"), "PUBLIC");
});

test("a confidential message shows neither its title nor an address that would give it away", () => {
  const m = deliveryText({ type: "payslip.published", title: "Your December payslip is ready", path: "/salary/payslips/abc" });
  assert.deepEqual(m, { text: PRIVATE_NOTICE, path: "/notifications" });
  assert.equal(deliveryText({ type: "account.password_reset", title: "x", path: null }), null);
  assert.deepEqual(deliveryText({ type: "task.assigned", title: "A task was assigned to you", path: "/tasks/1" }), { text: "A task was assigned to you", path: "/tasks/1" });
});

test("every notification type written in the code has a decided class", () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(e) ? [p] : []; });
  const areas = new Set<string>();
  for (const f of [...files("app"), ...files("lib")]) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:notification\.create(?:Many)?|notifyAboutTask)\(/g)) {
      const type = src.slice(m.index, m.index! + 420).match(/\btype: ["`]([a-z-]+)\./);
      if (type) areas.add(type[1]);
    }
  }
  assert.ok(areas.size > 15, "found the writers");
  const policy = readFileSync("lib/delivery-policy.ts", "utf8").split("BY_AREA")[1].split("};")[0];
  const missing = [...areas].filter((a) => !new RegExp(`(^|[\\s"])${a}"?: "`, "m").test(policy));
  assert.deepEqual(missing, [], "classify each new area in lib/delivery-policy.ts");
});

test("retries: growing waits, then failed; refused fails at once; a rate limit waits as told and is not a failed try", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => deliveryDelayMs(n) / 60_000), [1, 5, 15, 60, 240, 240]);
  const r = afterSend({ kind: "retry", message: "x".repeat(900) }, 1, now);
  assert.equal(r.status, "RETRY");
  assert.equal(r.nextAttemptAt!.getTime() - now.getTime(), 60_000);
  assert.equal(r.error!.length, 300);
  assert.equal(afterSend({ kind: "retry", message: "x" }, MAX_DELIVERY_ATTEMPTS, now).status, "FAILED");
  assert.equal(afterSend({ kind: "refused", message: "DMs are off" }, 1, now).status, "FAILED");
  const l = afterSend({ kind: "limited", afterMs: 2500 }, MAX_DELIVERY_ATTEMPTS, now);
  assert.deepEqual([l.status, l.countsAsTry, l.nextAttemptAt!.getTime() - now.getTime()], ["RETRY", false, 2500]);
  assert.equal(afterSend({ kind: "limited", afterMs: NaN }, 1, now).nextAttemptAt!.getTime() - now.getTime(), 60_000);
});
