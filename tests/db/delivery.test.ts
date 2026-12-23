import "./setup";
import { makePerson } from "./setup";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import type { SendResult } from "../../lib/delivery-policy";
import { deliverPending, queueDelivery, retryDelivery, type OutgoingMessage } from "../../lib/delivery-server";

// The delivery queue against a real PostgreSQL, with a fake sender.

after(() => db.$disconnect());
// Each test starts with nothing waiting (this database exists only for tests).
beforeEach(() => db.notificationDelivery.updateMany({ where: { status: { in: ["PENDING", "RETRY", "PROCESSING"] } }, data: { status: "CANCELLED", claimedAt: null } }));

const C = "DISCORD_DM" as const;
async function queued(type = "task.assigned", title = "A task was assigned to you") {
  const p = await makePerson();
  const n = await db.notification.create({ data: { userId: p.id, type, title } });
  const ok = await queueDelivery(db, n, C);
  const row = () => db.notificationDelivery.findUniqueOrThrow({ where: { notificationId_channel: { notificationId: n.id, channel: C } } });
  return { p, n, ok, row };
}
const fake = (result: SendResult | (() => Promise<SendResult>)) => {
  const got: OutgoingMessage[] = [];
  return { got, send: async (m: OutgoingMessage) => { got.push(m); return typeof result === "function" ? result() : result; } };
};

test("delivery: queued twice, sent once, by two workers at the same time", async () => {
  const qs = [await queued(), await queued(), await queued()];
  await queueDelivery(db, qs[0].n, C);
  const f = fake(async () => { await new Promise((r) => setTimeout(r, 20)); return { kind: "sent", externalId: "m1" }; });
  const [a, b] = await Promise.all([deliverPending(C, f.send), deliverPending(C, f.send)]);
  assert.equal(a.sent + b.sent, 3);
  assert.equal(new Set(f.got.map((m) => m.id)).size, 3);
  assert.equal(f.got.length, 3);
  const row = await qs[0].row();
  assert.deepEqual([row.status, row.attempts, row.externalId, row.claimedAt], ["DELIVERED", 1, "m1", null]);
  assert.equal((await deliverPending(C, f.send)).sent, 0);
});

test("delivery: account security is never queued, and confidential text is generic", async () => {
  const s = await queued("account.password_reset", "Your password was reset");
  assert.equal(s.ok, false);
  assert.equal(await db.notificationDelivery.count({ where: { notificationId: s.n.id } }), 0);
  await queued("payslip.published", "Your December payslip is ready");
  const f = fake({ kind: "sent" });
  await deliverPending(C, f.send);
  assert.equal(f.got.length, 1);
  assert.doesNotMatch(JSON.stringify(f.got), /payslip|December/i);
});

test("delivery: someone who left, or who already read it, gets nothing", async () => {
  const [gone, read] = [await queued(), await queued()];
  await db.user.update({ where: { id: gone.p.id }, data: { status: "DEACTIVATED" } });
  await db.notification.update({ where: { id: read.n.id }, data: { readAt: new Date() } });
  const f = fake({ kind: "sent" });
  assert.equal((await deliverPending(C, f.send)).cancelled, 2);
  assert.equal(f.got.length, 0);
});

test("delivery: a crashed worker's claim is recovered, and the late worker cannot overwrite the result", async () => {
  const q = await queued();
  let release!: () => void;
  const slow = fake(() => new Promise<SendResult>((r) => { release = () => r({ kind: "refused", message: "late" }); }));
  const first = deliverPending(C, slow.send);
  while (slow.got.length === 0) await new Promise((r) => setTimeout(r, 5));
  const f = fake({ kind: "sent" });
  assert.equal((await deliverPending(C, f.send)).sent, 0, "still claimed");
  assert.equal((await deliverPending(C, f.send, () => new Date(Date.now() + 6 * 60_000))).sent, 1, "recovered after the lease");
  release();
  assert.equal((await first).failed, 0);
  assert.equal((await q.row()).status, "DELIVERED");
});

test("delivery: failures wait and retry, a thrown error keeps no detail, and a rate limit stops the pass", async () => {
  const q = await queued();
  const boom = fake(async () => { throw new Error("https://discord.example/secret-token"); });
  assert.equal((await deliverPending(C, boom.send)).retrying, 1);
  const row = await q.row();
  assert.equal(row.status, "RETRY");
  assert.ok(row.nextAttemptAt > new Date());
  assert.doesNotMatch(row.lastError!, /secret/);
  assert.equal((await deliverPending(C, boom.send)).retrying, 0, "not before its time");

  const [a, b] = [await queued(), await queued()];
  const lim = fake({ kind: "limited", afterMs: 5000 });
  assert.equal((await deliverPending(C, lim.send)).limited, true);
  assert.equal(lim.got.length, 1);
  const rows = [await a.row(), await b.row()];
  assert.deepEqual(rows.map((r) => r.status).sort(), ["PENDING", "RETRY"]);
  assert.deepEqual(rows.map((r) => r.attempts), [0, 0]);
});

test("delivery: a refused message fails at once and an administrator can try it again, once", async () => {
  const q = await queued();
  assert.equal((await deliverPending(C, fake({ kind: "refused", message: "Direct messages are off" }).send)).failed, 1);
  const id = (await q.row()).id;
  assert.deepEqual([await retryDelivery(db, id), await retryDelivery(db, id)], [true, false]);
  assert.equal((await deliverPending(C, fake({ kind: "sent" }).send)).sent, 1);
});
