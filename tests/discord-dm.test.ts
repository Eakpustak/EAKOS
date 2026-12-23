import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dmPayload, escapeDiscord, readRefusal } from "../lib/discord-dm";
import { discordJobOn } from "../lib/discord-worker";

const env = { APP_URL: "https://eakos.example", DISCORD_APPLICATION_ID: "1".repeat(18), DISCORD_CLIENT_SECRET: "s", DISCORD_BOT_TOKEN: "b", DISCORD_GUILD_ID: "2".repeat(18) };
const id = "c".repeat(25);

test("messages are off unless switched on AND set up", () => {
  assert.equal(discordJobOn({ ...env, DISCORD_JOB: "on" }), true);
  for (const e of [env, { ...env, DISCORD_JOB: "" }, { ...env, DISCORD_JOB: "off" }, { ...env, DISCORD_JOB: "true" }, { DISCORD_JOB: "on" }, { ...env, DISCORD_JOB: "on", DISCORD_BOT_TOKEN: "" }]) assert.equal(discordJobOn(e), false);
  assert.match(readFileSync("instrumentation.ts", "utf8"), /startDiscordWorker\(\)/);
  assert.match(readFileSync(".env.example", "utf8"), /^DISCORD_JOB=off$/m);
  assert.ok(readFileSync("docker-compose.yml", "utf8").includes("DISCORD_JOB: ${DISCORD_JOB:-off}"));
});

test("a message cannot ping anyone, format itself or hide a link", () => {
  const p = dmPayload({ id, userId: "u", text: "@everyone **hi** [click](https://bad.example) <@123>", path: "/tasks/1" }, "https://eakos.example");
  assert.deepEqual(p.allowed_mentions, { parse: [] });
  assert.doesNotMatch(String(p.content), /(^|[^\\])[@*[\]()<>]/);
  assert.equal(p.nonce, id);
  assert.equal(p.enforce_nonce, true);
  assert.equal((p.components as { components: { url: string }[] }[])[0].components[0].url, "https://eakos.example/tasks/1");
  assert.equal(dmPayload({ id, userId: "u", text: "x", path: "/a" }, null).components, undefined);
  assert.ok(escapeDiscord("*".repeat(5000)).length <= 1000);
});

test("what Discord's refusals mean", () => {
  assert.deepEqual(readRefusal(429, { retry_after: 64.57 }), { kind: "limited", afterMs: 64570 });
  assert.equal(readRefusal(401, {}).kind, "limited", "a wrong bot token loses no messages");
  assert.equal(readRefusal(403, { code: 50007 }).kind, "refused");
  assert.equal(readRefusal(403, { code: 50278 }).kind, "refused");
  assert.equal(readRefusal(502, {}).kind, "retry");
  assert.equal(readRefusal(400, { code: 50035 }).kind, "refused");
});
