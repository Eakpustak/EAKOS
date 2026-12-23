/**
 * The few calls EAK OS makes to Discord. Server only. Errors never carry a response body, a token or a URL, so they are safe to log.
 * With any of the settings missing the integration is off and nothing here is used.
 */
export type DiscordConfig = { applicationId: string; clientSecret: string; botToken: string; guildId: string; redirectUri: string; base: string };
export type DiscordIdentity = { id: string; name: string };
/** What linking needs from Discord. Tests pass a fake. */
export type DiscordLinkApi = { identify(code: string, verifier: string): Promise<DiscordIdentity>; isMember(discordUserId: string): Promise<boolean> };

export class DiscordError extends Error {
  constructor(message: string, readonly status: number | null = null) { super(message); this.name = "DiscordError"; }
}

const API = "https://discord.com/api/v10";
const SNOWFLAKE = /^\d{15,22}$/;

export function loadDiscordConfig(env: Record<string, string | undefined> = process.env): DiscordConfig | null {
  const v = (k: string) => (env[k] ?? "").trim();
  const base = (v("APP_URL") || v("NEXTAUTH_URL")).replace(/\/+$/, "");
  const c = { applicationId: v("DISCORD_APPLICATION_ID"), clientSecret: v("DISCORD_CLIENT_SECRET"), botToken: v("DISCORD_BOT_TOKEN"), guildId: v("DISCORD_GUILD_ID") };
  if (!base || !c.clientSecret || !c.botToken || !SNOWFLAKE.test(c.applicationId) || !SNOWFLAKE.test(c.guildId)) return null;
  return { ...c, base, redirectUri: `${base}/api/discord/link/callback` };
}

/** `identify` only: who the person is on Discord. No email, no servers, no messages. */
export function buildLinkUrl(c: DiscordConfig, state: string, challenge: string): string {
  return `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: c.applicationId, redirect_uri: c.redirectUri, response_type: "code", scope: "identify", state,
    code_challenge: challenge, code_challenge_method: "S256", prompt: "consent",
  })}`;
}

/** Names on Discord can hold control characters and be very long. */
export function cleanDiscordName(raw: unknown): string {
  return String(raw ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 60) || "Discord user";
}

export function discordLinkApi(c: DiscordConfig, f: typeof fetch = fetch): DiscordLinkApi {
  const call = async (what: string, path: string, init: RequestInit): Promise<Response> => {
    try {
      return await f(`${API}${path}`, { ...init, headers: { "User-Agent": `DiscordBot (${c.base}, 1)`, ...init.headers }, redirect: "error", signal: AbortSignal.timeout(8000) });
    } catch {
      throw new DiscordError(`Discord could not be reached (${what})`);
    }
  };
  const form = (fields: Record<string, string>): RequestInit => ({
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.applicationId, client_secret: c.clientSecret, ...fields }).toString(),
  });
  return {
    async identify(code, verifier) {
      const res = await call("token", "/oauth2/token", form({ grant_type: "authorization_code", code, redirect_uri: c.redirectUri, code_verifier: verifier }));
      if (!res.ok) throw new DiscordError("Discord refused the sign-in", res.status);
      const token = ((await res.json().catch(() => ({}))) as { access_token?: unknown }).access_token;
      if (typeof token !== "string" || !token) throw new DiscordError("Discord returned no token");
      try {
        const me = await call("identity", "/users/@me", { headers: { Authorization: `Bearer ${token}` } });
        if (!me.ok) throw new DiscordError("Discord did not say who this is", me.status);
        const u = (await me.json().catch(() => ({}))) as { id?: unknown; username?: unknown; global_name?: unknown };
        if (typeof u.id !== "string" || !SNOWFLAKE.test(u.id)) throw new DiscordError("Discord returned no account id");
        return { id: u.id, name: cleanDiscordName(u.global_name || u.username) };
      } finally {
        // The token has done its one job. It is never stored; revoking it is a courtesy that must not fail the link.
        await call("revoke", "/oauth2/token/revoke", form({ token, token_type_hint: "access_token" })).catch(() => undefined);
      }
    },
    async isMember(id) {
      const res = await call("member", `/guilds/${c.guildId}/members/${encodeURIComponent(id)}`, { headers: { Authorization: `Bot ${c.botToken}` } });
      if (res.ok) return true;
      // 10007 unknown member, 10013 unknown user. Any other refusal is our own set-up (bot not in the server, bad token), not an answer.
      const errorCode = ((await res.json().catch(() => ({}))) as { code?: unknown }).code;
      if (res.status === 404 && (errorCode === 10007 || errorCode === 10013)) return false;
      throw new DiscordError("The server membership could not be checked", res.status);
    },
  };
}

/** What the administrator page asks of Discord, with the bot's own token. */
export type DiscordAdminApi = { check(): Promise<{ bot: string; server: string }>; registerCommands(commands: unknown[]): Promise<number> };

export function discordAdminApi(c: DiscordConfig, f: typeof fetch = fetch): DiscordAdminApi {
  const ask = async (what: string, path: string, init: RequestInit = {}): Promise<unknown> => {
    let res: Response;
    try {
      res = await f(`${API}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(8000), headers: { Authorization: `Bot ${c.botToken}`, "Content-Type": "application/json", "User-Agent": `DiscordBot (${c.base}, 1)` } });
    } catch {
      throw new DiscordError("Discord could not be reached. Try again in a minute.");
    }
    if (res.status === 401) throw new DiscordError("Discord does not accept the bot token. Create a new one and put it in DISCORD_BOT_TOKEN.", 401);
    if (res.status === 429) throw new DiscordError("Discord asked us to slow down. Try again in a few minutes.", 429);
    if (!res.ok) throw new DiscordError(`${what} (Discord answered ${res.status})`, res.status);
    return res.json().catch(() => ({}));
  };
  return {
    async check() {
      const me = (await ask("The bot could not be read", "/users/@me")) as { username?: unknown };
      const guild = (await ask("The bot is not in the company server, or DISCORD_GUILD_ID is wrong", `/guilds/${c.guildId}`)) as { name?: unknown };
      return { bot: cleanDiscordName(me.username), server: cleanDiscordName(guild.name) };
    },
    /** Replaces the full list for the company server, so running it again is harmless. */
    async registerCommands(commands) {
      const done = await ask("The commands could not be added. Check that the bot was invited with applications.commands", `/applications/${c.applicationId}/guilds/${c.guildId}/commands`, { method: "PUT", body: JSON.stringify(commands) });
      return Array.isArray(done) ? done.length : 0;
    },
  };
}
