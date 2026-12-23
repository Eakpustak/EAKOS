import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildLinkUrl, cleanDiscordName, discordAdminApi, discordLinkApi, DiscordError, loadDiscordConfig } from "../lib/discord-api";

const env = { APP_URL: "https://eakos.example/", DISCORD_APPLICATION_ID: "123456789012345678", DISCORD_CLIENT_SECRET: "client-secret", DISCORD_BOT_TOKEN: "bot-token", DISCORD_GUILD_ID: "223456789012345678" };
const cfg = loadDiscordConfig(env)!;
const ME = "323456789012345678";

type Call = { url: string; init: RequestInit };
function fakeFetch(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(answers).find((k) => url.endsWith(k));
    if (!key) throw new Error(`unexpected call ${url}`);
    return answers[key]();
  }) as unknown as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200) => () => new Response(JSON.stringify(b), { status });
const good = { "/oauth2/token": json({ access_token: "user-token" }), "/users/@me": json({ id: ME, username: "asha", global_name: "Asha" }), "/oauth2/token/revoke": json({}) };

test("off unless every setting is present and valid", () => {
  assert.ok(cfg);
  for (const k of ["APP_URL", "DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID"]) assert.equal(loadDiscordConfig({ ...env, [k]: "" }), null, k);
  assert.equal(loadDiscordConfig({ ...env, DISCORD_GUILD_ID: "my server" }), null);
  assert.equal(loadDiscordConfig({}), null);
});

test("the consent page asks for identity only, with state and PKCE, and carries no secret", () => {
  const u = new URL(buildLinkUrl(cfg, "st", "ch"));
  assert.equal(u.origin + u.pathname, "https://discord.com/oauth2/authorize");
  assert.deepEqual(Object.fromEntries(u.searchParams), {
    client_id: env.DISCORD_APPLICATION_ID, redirect_uri: "https://eakos.example/api/discord/link/callback", response_type: "code",
    scope: "identify", state: "st", code_challenge: "ch", code_challenge_method: "S256", prompt: "consent",
  });
});

test("identify: exchanges the code with the verifier, reads the account, and always gives the token back", async () => {
  const { f, calls } = fakeFetch(good);
  assert.deepEqual(await discordLinkApi(cfg, f).identify("code1", "ver1"), { id: ME, name: "Asha" });
  assert.deepEqual(calls.map((c) => c.url.replace("https://discord.com/api/v10", "")), ["/oauth2/token", "/users/@me", "/oauth2/token/revoke"]);
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.equal(body.get("code_verifier"), "ver1");
  assert.equal(body.get("redirect_uri"), cfg.redirectUri);
  assert.equal(new URLSearchParams(String(calls[2].init.body)).get("token"), "user-token");

  const bad = fakeFetch({ ...good, "/users/@me": json({}, 500) });
  await assert.rejects(discordLinkApi(cfg, bad.f).identify("c", "v"), DiscordError);
  assert.ok(bad.calls.some((c) => c.url.endsWith("/revoke")), "given back even when the read fails");
  const noRevoke = fakeFetch({ ...good, "/oauth2/token/revoke": () => { throw new Error("down"); } });
  assert.equal((await discordLinkApi(cfg, noRevoke.f).identify("c", "v")).id, ME);
});

test("errors never contain a secret, a token or what Discord answered", async () => {
  const cases = [
    fakeFetch({ "/oauth2/token": json({ error: "client-secret user-token" }, 400) }),
    fakeFetch({ "/oauth2/token": () => { throw new Error("connect https://discord.com client-secret"); } }),
    fakeFetch({ ...good, "/users/@me": json({ id: "not-an-id" }) }),
  ];
  for (const c of cases) await assert.rejects(discordLinkApi(cfg, c.f).identify("c", "v"), (e: Error) => {
    assert.ok(e instanceof DiscordError);
    assert.doesNotMatch(`${e.message} ${e.stack}`, /client-secret|user-token|bot-token|not-an-id/);
    return true;
  });
});

test("membership: a clear no is no; a set-up problem is an error, not a no", async () => {
  const ask = (r: () => Response) => discordLinkApi(cfg, fakeFetch({ [`/guilds/${env.DISCORD_GUILD_ID}/members/${ME}`]: r }).f).isMember(ME);
  assert.equal(await ask(json({ user: {} })), true);
  assert.equal(await ask(json({ code: 10007 }, 404)), false);
  assert.equal(await ask(json({ code: 10013 }, 404)), false);
  for (const r of [json({ code: 10004 }, 404), json({ code: 0 }, 401), json({}, 403), json({}, 429), json({}, 500)]) await assert.rejects(ask(r), DiscordError);
});

test("names from Discord are cleaned", () => {
  assert.equal(cleanDiscordName("  A\u202Esha\n\u0000 K  "), "Asha K");
  assert.equal(cleanDiscordName("x".repeat(500)).length, 60);
  assert.equal(cleanDiscordName(null), "Discord user");
});

test("wiring: both routes check the session, removing access removes the link, and no secret reaches a page", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  for (const r of ["start", "callback"]) {
    const src = read(`app/api/discord/link/${r}/route.ts`);
    assert.match(src, /await activeSessionUser\(\)/);
    assert.match(src, /mustChangePassword/);
  }
  const admin = read("app/admin/users/actions.ts");
  assert.match(admin.split("export async function setUserStatus")[1].split("\n}\n")[0], /removeDiscordLink\(tx, id\)/);
  assert.match(admin.split("export async function offboardPerson")[1].split("\n}\n")[0], /removeDiscordLink\(tx, id\)/);
  assert.doesNotMatch(read("app/settings/page.tsx"), /botToken|clientSecret/);
  assert.doesNotMatch(read("middleware.ts").replace("api/discord/interactions", ""), /discord/, "the link routes stay behind sign-in");
  for (const k of ["DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID"]) {
    assert.match(read(".env.example"), new RegExp(`^${k}=$`, "m"));
    assert.ok(read("docker-compose.yml").includes(`${k}: \${${k}:-}`));
  }
});

test("administrator calls: plain advice for each problem, never what Discord answered or a token", async () => {
  const api = (r: () => Response) => discordAdminApi(cfg, (async (url: string) => (url.endsWith("/users/@me") ? new Response('{"username":"eakbot"}') : r())) as unknown as typeof fetch);
  assert.deepEqual(await api(json({ name: "EAK" })).check(), { bot: "eakbot", server: "EAK" });
  assert.equal(await api(json([{}, {}])).registerCommands([]), 2);
  for (const [r, re] of [[json({ message: "bot-token" }, 401), /DISCORD_BOT_TOKEN/], [json({ message: "bot-token" }, 403), /not in the company server/], [json({}, 429), /slow down/]] as const) {
    await assert.rejects(api(r).check(), (e: Error) => { assert.match(e.message, re); assert.doesNotMatch(e.message, /bot-token/); return true; });
  }
});

test("the administrator page is for administrators and shows no setting's value", () => {
  const page = readFileSync("app/admin/integrations/discord/page.tsx", "utf8"), act = readFileSync("app/admin/integrations/discord/actions.ts", "utf8");
  assert.match(page, /await requireAdmin\(\)/);
  assert.doesNotMatch(page, /cfg\.(?!base\b)\w+|botToken|clientSecret|publicKey|notification\.title/);
  for (const part of act.split("export async function ").slice(1)) assert.match(part.split("\n")[1], /await requireAdmin\(\)/, part.slice(0, 30));
});
