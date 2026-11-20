import { createHash, createHmac, createPublicKey, createVerify, randomBytes, timingSafeEqual } from "node:crypto";
import type { FetchLike } from "./google-calendar";
import { GoogleError } from "./google-calendar";
import { newPkce, newState } from "./google-oauth";

/**
 * Sign in with Google (employees). OpenID Connect authorization-code flow with PKCE, state and nonce, run by the server.
 *
 * Safety rules (docs/google-signin-calendar-meet-setup.md):
 *  - Authentication only. It asks for `openid email` and nothing else; it never grants calendar access, and calendar meetings stay owned by the company account.
 *  - The ID token is VERIFIED: RS256 signature against Google's published keys, issuer, audience (our client id), expiry, nonce, and email_verified.
 *  - A person is matched by Google's stable `sub`, never by email alone. Nobody is linked automatically and nobody is registered by signing in:
 *    an existing, active EAK OS person links their Google account while signed in (Account settings), and only then can sign in with it.
 *  - The callback never creates a session itself. It hands the browser a one-time ticket (60 seconds, stored as a hash, single use) that the sign-in form redeems.
 */
export const SIGNIN_COOKIE = "eak_google_signin";
export const SIGNIN_TTL_SEC = 600;
export const TICKET_TTL_MS = 60_000;
export const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
export const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

export type SignInMode = "login" | "link";
export type SignInClient = { clientId: string; clientSecret: string; redirectUri: string };

export function loadSignInClient(env: Record<string, string | undefined> = process.env): SignInClient | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? "").trim(), clientSecret = (env.GOOGLE_CLIENT_SECRET ?? "").trim();
  const base = (env.APP_URL || env.NEXTAUTH_URL || "").trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !base) return null;
  return { clientId, clientSecret, redirectUri: `${base}/api/google/signin-callback` };
}

export { newPkce, newState };
export const newNonce = () => randomBytes(24).toString("base64url");

export function buildSignInUrl(c: SignInClient, state: string, nonce: string, challenge: string): string {
  const p = new URLSearchParams({
    client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: "openid email", state, nonce,
    code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

export type SignInPending = { state: string; nonce: string; verifier: string; mode: SignInMode; userId?: string; exp: number };
const b64u = (b: Buffer) => b.toString("base64url");
export function signSignInPending(p: SignInPending, secret: string): string {
  const body = b64u(Buffer.from(JSON.stringify(p)));
  return `${body}.${b64u(createHmac("sha256", secret).update(body).digest())}`;
}
export function readSignInPending(cookie: string | undefined, secret: string, nowMs: number): SignInPending | null {
  if (!cookie) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", secret).update(body).digest(), got = Buffer.from(sig, "base64url");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as SignInPending;
    return p.exp > nowMs && p.state && p.nonce && p.verifier && (p.mode === "login" || p.mode === "link") ? p : null;
  } catch { return null; }
}

export type Jwk = { kid?: string; kty: string; n?: string; e?: string; alg?: string };
export type IdClaims = { sub: string; email: string };

/** Throws GoogleError (never retryable) with a plain reason when the token must not be trusted. */
export function verifyIdToken(idToken: string, jwks: Jwk[], expect: { clientId: string; nonce: string; nowMs: number }): IdClaims {
  const bad = (why: string): never => { throw new GoogleError(`Google sign-in was refused: ${why}`, 401, false); };
  const parts = (idToken ?? "").split(".");
  if (parts.length !== 3) return bad("malformed token");
  let header: { alg?: string; kid?: string }, claims: { iss?: string; aud?: string | string[]; exp?: number; iat?: number; nonce?: string; sub?: string; email?: string; email_verified?: boolean | string; azp?: string };
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  } catch { return bad("malformed token"); }
  if (header.alg !== "RS256") return bad("unexpected signing algorithm");
  const jwk = jwks.find((k) => k.kid && k.kid === header.kid && k.kty === "RSA");
  if (!jwk) return bad("unknown signing key");
  let ok = false;
  try {
    ok = createVerify("RSA-SHA256").update(`${parts[0]}.${parts[1]}`).verify(createPublicKey({ key: jwk as never, format: "jwk" }), Buffer.from(parts[2], "base64url"));
  } catch { ok = false; }
  if (!ok) return bad("bad signature");
  if (!claims.iss || !ISSUERS.includes(claims.iss)) return bad("wrong issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(expect.clientId)) return bad("wrong audience");
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= expect.nowMs) return bad("token expired");
  if (typeof claims.iat === "number" && claims.iat * 1000 > expect.nowMs + 5 * 60_000) return bad("token issued in the future");
  if (!claims.nonce || claims.nonce !== expect.nonce) return bad("nonce mismatch");
  if (claims.email_verified !== true && claims.email_verified !== "true") return bad("the Google email is not verified");
  if (!claims.sub || !claims.email) return bad("missing account details");
  return { sub: String(claims.sub), email: String(claims.email).toLowerCase() };
}

export async function fetchJwks(f: FetchLike): Promise<Jwk[]> {
  const res = await f(JWKS_URL, { method: "GET" });
  if (!res.ok) throw new GoogleError("Could not fetch Google's signing keys", res.status, true);
  return ((JSON.parse(await res.text()) as { keys?: Jwk[] }).keys ?? []);
}

/** Code -> verified identity. */
export async function completeSignIn(c: SignInClient, f: FetchLike, code: string, verifier: string, nonce: string, nowMs: number): Promise<IdClaims> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: c.redirectUri, client_id: c.clientId, client_secret: c.clientSecret, code_verifier: verifier }).toString();
  const res = await f("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const text = await res.text();
  if (!res.ok) throw new GoogleError("Google refused the sign-in", res.status, false);
  const idToken = (JSON.parse(text) as { id_token?: string }).id_token;
  if (!idToken) throw new GoogleError("Google did not return an identity token", 200, false);
  return verifyIdToken(idToken, await fetchJwks(f), { clientId: c.clientId, nonce, nowMs });
}

export const newTicket = () => randomBytes(32).toString("base64url");
export const hashTicket = (t: string) => createHash("sha256").update(t).digest("hex");
