import "./setup";
import { makePerson } from "./setup";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import type { DiscordConfig } from "../../lib/discord-api";
import { deliverPending } from "../../lib/delivery-server";
import { discordDmSender, queueDiscordDms } from "../../lib/discord-dm";
import { setDiscordMessages } from "../../lib/services/discord-link";

// Notification -> queue -> Discord, against a real PostgreSQL and a fake Discord.

after(() => db.$disconnect());
beforeEach(async () => {
  await db.discordUserLink.deleteMany({});
  await db.notificationDelivery.updateMany({ where: { status: { in: ["PENDING", "RETRY", "PROCESSING"] } }, data: { status: "CANCELLED", claimedAt: null } });
});
const cfg: DiscordConfig = { applicationId: "1".repeat(18), clientSecret: "s", botToken: "bot-token", guildId: "2".repeat(18), redirectUri: "https://x.test/cb", base: "https://x.test" };
let next = 0;
async function linked(linkedAt = new Date(Date.now() - 60_000)) {
  const p = await makePerson();
  const discordUserId = `4${String(Date.now())}${String(next++).padStart(4, "0")}`;
  await db.discordUserLink.create({ data: { userId: p.id, discordUserId, discordName: "A", linkedAt } });
  return { ...p, discordUserId };
}
const notify = (userId: string, type = "task.assigned", title = "A task was assigned to you", createdAt = new Date()) => db.notification.create({ data: { userId, type, title, createdAt } });
function discord(message: () => Response = () => new Response('{"id":"m1"}')) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const path = url.replace("https://discord.com/api/v10", "");
    calls.push({ path, body: JSON.parse(String(init.body)) });
    return path === "/users/@me/channels" ? new Response('{"id":"dm1"}') : message();
  }) as unknown as typeof fetch;
  return { calls, run: async () => { const queued = await queueDiscordDms(); return { queued, ...(await deliverPending("DISCORD_DM", discordDmSender(cfg, f))) }; } };
}

test("dm: a new notification is sent once, and the conversation is opened once", async () => {
  const p = await linked(), d = discord();
  await notify(p.id);
  assert.deepEqual([(await d.run()).sent, (await d.run()).sent], [1, 0]);
  await notify(p.id);
  assert.equal((await d.run()).sent, 1);
  assert.deepEqual(d.calls.map((c) => c.path), ["/users/@me/channels", "/channels/dm1/messages", "/channels/dm1/messages"]);
  assert.equal(d.calls[0].body.recipient_id, p.discordUserId);
});

test("dm: two servers at once queue and send one copy", async () => {
  const p = await linked(), d = discord();
  await notify(p.id);
  const r = await Promise.all([d.run(), d.run()]);
  assert.equal(r[0].sent + r[1].sent, 1);
  assert.equal(d.calls.filter((c) => c.path.endsWith("/messages")).length, 1);
});

test("dm: nothing for people who are not linked, switched it off or left; nothing old, read, or from before linking; never account security", async () => {
  const d = discord();
  await notify((await makePerson()).id);
  const off = await linked(); await setDiscordMessages(off, false); await notify(off.id);
  const gone = await linked(); await db.user.update({ where: { id: gone.id }, data: { status: "DEACTIVATED" } }); await notify(gone.id);
  const p = await linked();
  await notify(p.id, "task.assigned", "before", new Date(Date.now() - 120_000));
  const old = await linked(new Date(Date.now() - 9 * 86_400_000)); await notify(old.id, "task.assigned", "old", new Date(Date.now() - 2 * 86_400_000));
  await notify(p.id, "account.password_reset", "Password reset");
  await db.notification.update({ where: { id: (await notify(p.id)).id }, data: { readAt: new Date() } });
  assert.equal((await d.run()).queued, 0);
  assert.equal(d.calls.length, 0);
});

test("dm: pay and HR details never reach Discord", async () => {
  const p = await linked(), d = discord();
  await notify(p.id, "payslip.published", "Your December payslip is ready");
  await notify(p.id, "leave.rejected", "Your sick leave was rejected");
  assert.equal((await d.run()).sent, 2);
  assert.doesNotMatch(JSON.stringify(d.calls), /payslip|December|leave|sick|rejected|salary/i);
});

test("dm: switching off drops waiting messages, and is audited once", async () => {
  const p = await linked(), d = discord();
  const n = await notify(p.id);
  await queueDiscordDms();
  assert.deepEqual([await setDiscordMessages(p, false), await setDiscordMessages(p, false)], [{ changed: true }, { changed: false }]);
  assert.equal((await d.run()).sent, 0);
  assert.equal((await db.notificationDelivery.findFirstOrThrow({ where: { notificationId: n.id } })).status, "CANCELLED");
  assert.equal(await db.auditEvent.count({ where: { actorUserId: p.id, action: "discord.messages_off" } }), 1);
});

test("dm: a lost conversation is reopened, closed messages fail without retrying, and Discord's answer is not stored", async () => {
  const p = await linked();
  const n = await notify(p.id);
  const row = () => db.notificationDelivery.findFirstOrThrow({ where: { notificationId: n.id } });
  assert.equal((await discord(() => new Response('{"code":10003}', { status: 404 })).run()).retrying, 1);
  assert.equal((await db.discordUserLink.findUniqueOrThrow({ where: { userId: p.id } })).dmChannelId, null);
  await db.notificationDelivery.update({ where: { id: (await row()).id }, data: { nextAttemptAt: new Date() } });
  const closed = discord(() => new Response('{"code":50007,"message":"secret detail"}', { status: 403 }));
  assert.equal((await closed.run()).failed, 1);
  assert.equal(closed.calls[0].path, "/users/@me/channels");
  const end = await row();
  assert.equal(end.status, "FAILED");
  assert.doesNotMatch(end.lastError!, /secret|bot-token/);
});
