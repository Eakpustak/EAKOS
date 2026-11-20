import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { GoogleError, type FetchLike } from "./google-calendar";

/**
 * "Connect Google account": the OAuth 2.0 authorization-code flow with PKCE, done by the server (no Playground, no pasted tokens).
 * Pure helpers plus `fetch`-injected calls, so tests run against a fake Google. The client id and secret live only in the server environment.
 *
 * Scopes are the least needed: sign-in identity (to show which account is connected) and calendar events.
 * `access_type=offline` + `prompt=consent` make Google return a refresh token every time.
 */
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"] as const;
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const OAUTH_COOKIE = "eak_google_oauth";
export const OAUTH_COOKIE_TTL_SEC = 600;

export type OAuthClient = { clientId: string; clientSecret: string; redirectUri: string };

export function loadOAuthClient(env: Record<string, string | undefined> = process.env): OAuthClient | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? "").trim(), clientSecret = (env.GOOGLE_CLIENT_SECRET ?? "").trim();
  const base = (env.APP_URL || env.NEXTAUTH_URL || "").trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !base) return null;
  return { clientId, clientSecret, redirectUri: `${base}/api/google/callback` };
}

const b64u = (b: Buffer) => b.toString("base64url");
export function newPkce(): { verifier: string; challenge: string } {
  const verifier = b64u(randomBytes(48));
  return { verifier, challenge: b64u(createHash("sha256").update(verifier).digest()) };
}
export const newState = () => b64u(randomBytes(24));

export function buildAuthUrl(c: OAuthClient, state: string, challenge: string, loginHint?: string): string {
  const p = new URLSearchParams({
    client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
    code_challenge: challenge, code_challenge_method: "S256",
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

/** The cookie that ties the callback to the browser and administrator that started it: signed, short-lived, HttpOnly. */
export type Pending = { state: string; verifier: string; userId: string; exp: number };
export function signPending(p: Pending, secret: string): string {
  const body = b64u(Buffer.from(JSON.stringify(p)));
  return `${body}.${b64u(createHmac("sha256", secret).update(body).digest())}`;
}
export function readPending(cookie: string | undefined, secret: string, nowMs: number): Pending | null {
  if (!cookie) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", secret).update(body).digest(), got = Buffer.from(sig, "base64url");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as Pending;
    return p.exp > nowMs && p.state && p.verifier && p.userId ? p : null;
  } catch { return null; }
}
export function stateMatches(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export type Tokens = { refreshToken: string; scope: string; email: string };

/** Email from the id_token. It arrives straight from Google's token endpoint over TLS, so it is read, not re-verified. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  try {
    const claims = JSON.parse(Buffer.from((idToken ?? "").split(".")[1] ?? "", "base64url").toString()) as { email?: string };
    return claims.email ? String(claims.email).toLowerCase() : null;
  } catch { return null; }
}

export async function exchangeCode(c: OAuthClient, f: FetchLike, code: string, verifier: string): Promise<Tokens> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: c.redirectUri, client_id: c.clientId, client_secret: c.clientSecret, code_verifier: verifier }).toString();
  const res = await f("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const text = await res.text();
  if (!res.ok) {
    let why = ""; try { why = String((JSON.parse(text) as { error?: string }).error ?? ""); } catch { /* not JSON */ }
    throw new GoogleError(`Google refused the sign-in${why ? ` (${why.slice(0, 60)})` : ""}`, res.status, false);
  }
  const j = JSON.parse(text) as { refresh_token?: string; scope?: string; id_token?: string };
  if (!j.refresh_token) throw new GoogleError("Google did not give a refresh token. Remove EAK OS at myaccount.google.com/permissions and connect again", 200, false);
  if (!(j.scope ?? "").split(" ").includes(CALENDAR_SCOPE)) throw new GoogleError("Calendar access was not granted. Tick the calendar permission and try again", 200, false);
  const email = emailFromIdToken(j.id_token);
  if (!email) throw new GoogleError("Google did not say which account signed in", 200, false);
  return { refreshToken: j.refresh_token, scope: j.scope ?? "", email };
}

/** Best effort: tell Google to forget the token when an admin disconnects. Never throws. */
export async function revokeToken(f: FetchLike, token: string): Promise<boolean> {
  try {
    const res = await f("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString() });
    return res.ok;
  } catch { return false; }
}
