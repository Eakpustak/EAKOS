import "./setup";
import { makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { DiscordError, type DiscordConfig, type DiscordLinkApi } from "../../lib/discord-api";
import { queueDelivery } from "../../lib/delivery-server";
import { ServiceError } from "../../lib/services/errors";
import { finishDiscordLink, LINK_TTL_MS, removeDiscordLink, startDiscordLink, unlinkDiscord, unlinkDiscordFor } from "../../lib/services/discord-link";

// Discord linking against a real PostgreSQL, with a fake Discord.

process.env.NEXTAUTH_SECRET ||= "only-for-tests";
after(() => db.$disconnect());
const cfg: DiscordConfig = { applicationId: "1".repeat(18), clientSecret: "s", botToken: "b", guildId: "2".repeat(18), redirectUri: "https://x.test/cb", base: "https://x.test" };
const snowflake = () => String(BigInt("300000000000000000") + BigInt(Math.floor(Math.random() * 1e15)));
const fake = (id = snowflake(), member = true) => {
  const seen: { code: string; verifier: string }[] = [];
  const api: DiscordLinkApi = { identify: async (code, verifier) => { seen.push({ code, verifier }); return { id, name: "Asha" }; }, isMember: async () => member };
  return { id, seen, api };
};
const begin = async (p: { id: string }, now?: Date) => new URL(await startDiscordLink(p, cfg, now)).searchParams.get("state")!;
const says = (re: RegExp) => (e: unknown) => { assert.ok(e instanceof ServiceError, String(e)); assert.match(e.message, re); return true; };
const linkOf = (userId: string) => db.discordUserLink.findUnique({ where: { userId } });

test("discord link: works once; the state is stored hashed and the verifier sealed", async () => {
  const p = await makePerson(), d = fake();
  const state = await begin(p);
  const row = await db.discordLinkState.findFirstOrThrow({ where: { userId: p.id } });
  assert.notEqual(row.stateHash, state);
  assert.deepEqual(await finishDiscordLink(p, { state, code: "c" }, d.api), { name: "Asha" });
  assert.ok(!row.verifierEnc.includes(d.seen[0].verifier));
  assert.equal((await linkOf(p.id))?.discordUserId, d.id);
  await assert.rejects(finishDiscordLink(p, { state, code: "c" }, d.api), says(/already used/));
  assert.equal(d.seen.length, 1);
  assert.equal(await db.auditEvent.count({ where: { actorUserId: p.id, action: "discord.link", outcome: "success" } }), 1);
  await assert.rejects(startDiscordLink(p, cfg), says(/Unlink it first/));
});

test("discord link: someone else's, an old, a replaced or an invented request is refused before Discord is asked", async () => {
  const [p, other] = [await makePerson(), await makePerson()], d = fake();
  const state = await begin(p);
  await assert.rejects(finishDiscordLink(other, { state, code: "c" }, d.api), says(/expired/));
  await assert.rejects(finishDiscordLink(p, { state, code: "c" }, d.api, new Date(Date.now() + LINK_TTL_MS + 1000)), says(/expired/));
  const newer = await begin(p);
  await assert.rejects(finishDiscordLink(p, { state, code: "c" }, d.api), says(/expired/));
  await assert.rejects(finishDiscordLink(p, { state: "", code: "c" }, d.api), says(/expired/));
  assert.equal(d.seen.length, 0);
  assert.deepEqual([await linkOf(p.id), await linkOf(other.id)], [null, null]);
  await finishDiscordLink(p, { state: newer, code: "c" }, d.api);
});

test("discord link: two callbacks at once use the request once", async () => {
  const p = await makePerson(), d = fake(), state = await begin(p);
  const r = await Promise.allSettled([finishDiscordLink(p, { state, code: "c" }, d.api), finishDiscordLink(p, { state, code: "c" }, d.api)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(d.seen.length, 1);
});

test("discord link: refused when declined, not in the server, taken by someone else, or Discord is down", async () => {
  const p = await makePerson(), holder = await makePerson(), d = fake();
  await assert.rejects(finishDiscordLink(p, { state: await begin(p), code: "" }, d.api), says(/cancelled/));
  await assert.rejects(finishDiscordLink(p, { state: await begin(p), code: "c" }, fake(undefined, false).api), says(/not in the company server/));
  await finishDiscordLink(holder, { state: await begin(holder), code: "c" }, d.api);
  await assert.rejects(finishDiscordLink(p, { state: await begin(p), code: "c" }, d.api), says(/another person/));
  assert.equal((await linkOf(holder.id))?.discordUserId, d.id);
  const down: DiscordLinkApi = { ...d.api, identify: async () => { throw new DiscordError("Discord could not be reached (token)"); } };
  await assert.rejects(finishDiscordLink(p, { state: await begin(p), code: "c" }, down), says(/could not confirm/));
  assert.equal(await linkOf(p.id), null);
});

test("discord link: someone deactivated halfway is not linked", async () => {
  const p = await makePerson(), d = fake(), state = await begin(p);
  const api: DiscordLinkApi = { ...d.api, isMember: async () => { await db.user.update({ where: { id: p.id }, data: { status: "DEACTIVATED" } }); return true; } };
  await assert.rejects(finishDiscordLink(p, { state, code: "c" }, api), says(/not active/));
  assert.equal(await linkOf(p.id), null);
});

test("discord unlink: removes the link, open requests and waiting messages, for that person only", async () => {
  const [p, other] = [await makePerson(), await makePerson()];
  for (const u of [p, other]) {
    await finishDiscordLink(u, { state: await begin(u), code: "c" }, fake().api);
    await queueDelivery(db, await db.notification.create({ data: { userId: u.id, type: "task.assigned", title: "t" } }), "DISCORD_DM");
  }
  const waiting = (userId: string) => db.notificationDelivery.count({ where: { status: "PENDING", notification: { userId } } });
  assert.deepEqual(await unlinkDiscord(p), { changed: true });
  assert.deepEqual(await unlinkDiscord(p), { changed: false });
  assert.deepEqual([await linkOf(p.id), await waiting(p.id), await waiting(other.id)], [null, 0, 1]);
  assert.ok(await linkOf(other.id));
  assert.equal(await db.$transaction((tx) => removeDiscordLink(tx, other.id)), true);
});

test("discord unlink by an administrator: only an administrator, audited, and the person is told in EAK OS only", async () => {
  const admin = await makePerson({ admin: true }), p = await makePerson();
  await finishDiscordLink(p, { state: await begin(p), code: "c" }, fake().api);
  await assert.rejects(unlinkDiscordFor(p, p.id), says(/Only an administrator/));
  assert.deepEqual([await unlinkDiscordFor(admin, p.id), await unlinkDiscordFor(admin, p.id)], [{ changed: true }, { changed: false }]);
  assert.equal(await linkOf(p.id), null);
  assert.equal(await db.notification.count({ where: { userId: p.id, type: "account.discord_unlinked" } }), 1);
  assert.equal(await db.auditEvent.count({ where: { actorUserId: admin.id, action: "discord.unlink", resourceId: p.id } }), 1);
});
