import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { COMMANDS, formValue, sharedDepartment } from "../lib/discord-commands";
import { dmPayload } from "../lib/discord-dm";
import { handleInteraction, loadInteractionConfig, say, signatureValid, type InteractionDeps } from "../lib/discord-interactions";
import { POST } from "../app/api/discord/interactions/route";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const hex = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex");
const env = { APP_URL: "https://eakos.example", DISCORD_APPLICATION_ID: "1".repeat(18), DISCORD_CLIENT_SECRET: "s", DISCORD_BOT_TOKEN: "b", DISCORD_GUILD_ID: "2".repeat(18), DISCORD_PUBLIC_KEY: hex };
const now = Date.now();
const ts = String(Math.floor(now / 1000));
const sig = (body: string, t = ts) => sign(null, Buffer.from(t + body), privateKey).toString("hex");

test("signature: only Discord's own, over these exact bytes, and recent", () => {
  const body = '{"type":1}';
  assert.equal(signatureValid(hex, { signature: sig(body), timestamp: ts }, body, now), true);
  assert.equal(signatureValid(hex, { signature: sig(body), timestamp: ts }, `${body} `, now), false, "changed body");
  assert.equal(signatureValid(hex, { signature: sig(body), timestamp: String(Number(ts) + 1) }, body, now), false, "changed time");
  const old = String(Number(ts) - 600);
  assert.equal(signatureValid(hex, { signature: sig(body, old), timestamp: old }, body, now), false, "an old request, replayed");
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex");
  assert.equal(signatureValid(other, { signature: sig(body), timestamp: ts }, body, now), false);
  for (const signature of [null, "", "zz", "00".repeat(64)]) assert.equal(signatureValid(hex, { signature, timestamp: ts }, body, now), false);
  assert.equal(signatureValid(hex, { signature: sig(body), timestamp: null }, body, now), false);
});

test("the endpoint: off until set up, refuses unsigned and oversized requests, answers a ping", async () => {
  const call = (body: string, headers: Record<string, string>) => POST(new Request("https://eakos.example/api/discord/interactions", { method: "POST", body, headers }));
  const signed = (b: string) => ({ "x-signature-ed25519": sig(b), "x-signature-timestamp": ts });
  const ping = '{"type":1}';
  const before = { ...process.env };
  try {
    delete process.env.DISCORD_PUBLIC_KEY;
    assert.equal((await call(ping, signed(ping))).status, 404);
    Object.assign(process.env, env);
    assert.equal((await call(ping, {})).status, 401);
    assert.equal((await call(ping, { ...signed("other") })).status, 401);
    const big = JSON.stringify({ type: 1, x: "a".repeat(70_000) });
    assert.equal((await call(big, signed(big))).status, 413);
    const bad = "not json";
    assert.equal((await call(bad, signed(bad))).status, 400);
    const ok = await call(ping, signed(ping));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { type: 1 });
  } finally { process.env = before; }
});

test("another app or another server is refused before anything is looked up", async () => {
  const cfg = loadInteractionConfig(env)!;
  const never = async () => { throw new Error("must not run"); };
  const d: InteractionDeps = { cfg, handle: never, suggest: never, followUp: never };
  const i = { id: "3".repeat(18), type: 2, application_id: cfg.applicationId, token: "t", user: { id: "4".repeat(18) } };
  assert.equal(await handleInteraction({ ...i, application_id: "9".repeat(18) }, d), null);
  assert.equal(await handleInteraction({ ...i, guild_id: "9".repeat(18) }, d), null);
  assert.equal(await handleInteraction({ ...i, id: "../x" }, d), null);
});

test("answers are private and cannot ping anyone", () => {
  const a = say("x".repeat(5000));
  assert.equal(a.data!.flags, 64);
  assert.deepEqual(a.data!.allowed_mentions, { parse: [] });
  assert.ok(String(a.data!.content).length <= 2000);
  assert.equal(loadInteractionConfig({ ...env, DISCORD_PUBLIC_KEY: "nope" }), null);
});

test("commands: valid for Discord, and none can approve or reject", () => {
  assert.deepEqual(COMMANDS.map((c) => c.name), ["help", "mytasks", "task", "blocker", "deadline", "project", "approval", "report"]);
  for (const c of COMMANDS) {
    assert.match(c.name, /^[a-z]{1,32}$/);
    assert.ok(c.description.length <= 100);
    const required = ((c as { options?: { required?: boolean; description: string }[] }).options ?? []).map((o) => { assert.ok(o.description.length <= 100); return !!o.required; });
    assert.deepEqual(required, [...required].sort((a, b) => Number(b) - Number(a)), "required options come first");
  }
  const src = readFileSync("lib/discord-commands.ts", "utf8");
  assert.doesNotMatch(src, /\.(create|createMany|update|updateMany|delete|deleteMany|upsert)\(/, "commands write only through services");
  assert.doesNotMatch(src, /member\??\.(roles|permissions)/, "Discord roles are never permissions");
});

test("form values are found wherever Discord nests them; a shared department prefers the primary", () => {
  assert.equal(formValue([{ type: 18, component: { type: 4, custom_id: "reason", value: "No paper" } }], "reason"), "No paper");
  assert.equal(formValue([{ type: 1, components: [{ type: 4, custom_id: "reason", value: "x" }] }], "reason"), "x");
  assert.equal(formValue(null, "reason"), "");
  const m = (departmentId: string, isPrimary = false) => ({ departmentId, isPrimary });
  assert.equal(sharedDepartment({ memberships: [m("a"), m("b", true)] }, { memberships: [m("a"), m("b")] }), "b");
  assert.equal(sharedDepartment({ memberships: [m("a", true)] }, { memberships: [m("c")] }), undefined);
});

test("buttons appear on a new task only, and only when commands are set up", () => {
  const m = { id: "c".repeat(25), userId: "u", text: "A task was assigned to you", path: "/tasks/t1", newTaskId: "t1" };
  const ids = (p: Record<string, unknown>) => (p.components as { components: { custom_id?: string }[] }[])[0].components.map((c) => c.custom_id ?? "link");
  assert.deepEqual(ids(dmPayload(m, "https://x.example", true)), ["task:ack:t1", "task:block:t1", "link"]);
  assert.deepEqual(ids(dmPayload(m, "https://x.example")), ["link"]);
  assert.deepEqual(ids(dmPayload({ ...m, newTaskId: null }, "https://x.example", true)), ["link"]);
});
