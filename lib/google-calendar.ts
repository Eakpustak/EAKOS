import { createHash, createSign } from "node:crypto";

/**
 * V3 slice 6.1: creates the Google Calendar event, and with it the Google Meet link, and invites everyone by email.
 * No SDK and no new dependency: a service-account JWT is signed with node:crypto and the Calendar REST API is called with `fetch`.
 * `fetch` is injected so the whole thing is tested against a fake Google (no network is used in tests).
 *
 * TWO WAYS TO SIGN IN (see DEPLOY.md):
 *  A. Personal / free @gmail.com (OAuth refresh token): set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN. Events live on that Gmail's calendar.
 *  B. Google Workspace (service account + domain-wide delegation): set GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, GOOGLE_CALENDAR_USER.
 * If both are set, OAuth (A) wins.
 *
 * What Google is told: the title, the agenda, the time and the invitees' email addresses. Never the deal, its value, call notes or outcome.
 */

type Common = { calendarId: string; tokenUri: string; apiBase: string };
export type GoogleConfig =
  | (Common & { mode: "oauth"; clientId: string; clientSecret: string; refreshToken: string; account: string })
  | (Common & { mode: "service"; serviceAccountEmail: string; privateKey: string; calendarUser: string });

export function loadGoogleConfig(env: Record<string, string | undefined> = process.env): GoogleConfig | null {
  const common: Common = {
    calendarId: (env.GOOGLE_CALENDAR_ID ?? "").trim() || "primary",
    tokenUri: "https://oauth2.googleapis.com/token",
    apiBase: "https://www.googleapis.com/calendar/v3",
  };
  const clientId = (env.GOOGLE_CLIENT_ID ?? "").trim(), clientSecret = (env.GOOGLE_CLIENT_SECRET ?? "").trim(), refreshToken = (env.GOOGLE_REFRESH_TOKEN ?? "").trim();
  if (clientId && clientSecret && refreshToken) return { ...common, mode: "oauth", clientId, clientSecret, refreshToken, account: (env.GOOGLE_ACCOUNT_EMAIL ?? "").trim() || "your Google account" };
  const email = (env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? "").trim();
  // Environment files keep a private key on one line with literal \n; turn them back into newlines.
  const key = (env.GOOGLE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  const user = (env.GOOGLE_CALENDAR_USER ?? "").trim();
  if (!email || !key || !user) return null;
  return { ...common, mode: "service", serviceAccountEmail: email, privateKey: key, calendarUser: user };
}

/** Safe to log and to show on a settings page: never the key or the token. */
export function describeGoogle(cfg: GoogleConfig | null): { on: boolean; account: string | null; calendarUser: string | null } {
  if (!cfg) return { on: false, account: null, calendarUser: null };
  return cfg.mode === "oauth" ? { on: true, account: "OAuth sign-in", calendarUser: cfg.account } : { on: true, account: cfg.serviceAccountEmail, calendarUser: cfg.calendarUser };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

export function signJwt(cfg: Extract<GoogleConfig, { mode: "service" }>, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: cfg.serviceAccountEmail, sub: cfg.calendarUser, scope: "https://www.googleapis.com/auth/calendar.events",
    aud: cfg.tokenUri, iat: nowSec, exp: nowSec + 3600,
  }));
  const sig = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(cfg.privateKey);
  return `${header}.${claims}.${b64url(sig)}`;
}

/** An error from Google that says whether trying again can help. The message never contains a token or a key. */
export class GoogleError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) { super(message); this.name = "GoogleError"; }
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

function classify(status: number, body: string): GoogleError {
  let reason = "";
  try { const j = JSON.parse(body) as { error?: { message?: string; status?: string } | string; error_description?: string }; reason = typeof j.error === "string" ? `${j.error} ${j.error_description ?? ""}` : j.error?.message ?? j.error?.status ?? ""; } catch { /* not JSON */ }
  const msg = `Google answered ${status}${reason ? `: ${reason.slice(0, 200)}` : ""}`;
  // 408, 429 and 5xx are worth another try; a 4xx about the request or the permissions is not fixed by waiting.
  return new GoogleError(msg, status, status === 408 || status === 429 || status >= 500);
}

let cached: { token: string; expiresAt: number; key: string } | null = null;
export function resetTokenCache() { cached = null; }

export async function accessToken(cfg: GoogleConfig, f: FetchLike, nowMs: number): Promise<string> {
  const key = cfg.mode === "oauth" ? `oauth|${cfg.clientId}|${cfg.refreshToken.slice(-8)}` : `${cfg.serviceAccountEmail}|${cfg.calendarUser}`;
  if (cached && cached.key === key && cached.expiresAt - 60_000 > nowMs) return cached.token;
  const body = (cfg.mode === "oauth"
    ? new URLSearchParams({ grant_type: "refresh_token", client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken })
    : new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signJwt(cfg, Math.floor(nowMs / 1000)) })).toString();
  const res = await f(cfg.tokenUri, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const text = await res.text();
  if (!res.ok) {
    const e = classify(res.status, text);
    // invalid_grant = the refresh token was revoked or expired (Testing-mode tokens last 7 days): waiting will not fix it.
    throw /invalid_grant/.test(text) ? new GoogleError("Google refused the saved sign-in (invalid_grant). Create a new GOOGLE_REFRESH_TOKEN; see DEPLOY.md", res.status, false) : e;
  }
  const j = JSON.parse(text) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new GoogleError("Google did not return an access token", res.status, false);
  cached = { token: j.access_token, expiresAt: nowMs + (j.expires_in ?? 3600) * 1000, key };
  return j.access_token;
}

/** Google event ids use only 0-9 and a-v and must be unique per calendar. Derived from the meeting id, so a retry after a crash finds the same event. */
export function googleEventId(meetingId: string): string {
  return createHash("sha256").update(`eakos-meeting:${meetingId}`).digest("hex").slice(0, 40);
}

export type EventInput = {
  meetingId: string; title: string; agenda: string | null; startsAt: Date; endsAt: Date; timeZone: string;
  attendees: { email: string; name: string }[]; portalUrl: string | null;
};

export function buildEventBody(i: EventInput, opts: { withMeet: boolean }) {
  const lines = [i.agenda ?? "", i.portalUrl ? `Meeting record: ${i.portalUrl}` : ""].filter(Boolean);
  const body: Record<string, unknown> = {
    summary: i.title,
    description: lines.join("\n\n"),
    start: { dateTime: i.startsAt.toISOString(), timeZone: i.timeZone },
    end: { dateTime: i.endsAt.toISOString(), timeZone: i.timeZone },
    attendees: i.attendees.map((a) => ({ email: a.email, displayName: a.name })),
    guestsCanModify: false, guestsCanInviteOthers: false, guestsCanSeeOtherGuests: true,
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }, { method: "email", minutes: 60 }] },
    status: "confirmed",
  };
  if (opts.withMeet) body.conferenceData = { createRequest: { requestId: googleEventId(i.meetingId), conferenceSolutionKey: { type: "hangoutsMeet" } } };
  return body;
}

export function meetUrlOf(event: { hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] } }): string | null {
  if (event.hangoutLink) return event.hangoutLink;
  return event.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ?? null;
}

export type SyncInput = EventInput & { status: string; googleEventId: string | null; meetUrl: string | null };
export type SyncResult = { googleEventId: string | null; meetUrl: string | null; cancelled: boolean; organizerEmail?: string | null };

/**
 * Bring the Google event in line with the meeting. Safe to repeat:
 *  - CANCELLED: delete the event (already gone is fine) and Google tells the invitees;
 *  - no event yet: insert with a fixed id (a 409 means an earlier try already made it: fetch and update it);
 *  - event exists: patch it (and ask for a Meet link only if it has none).
 * `sendUpdates=all` makes Google email invitations, changes and cancellations to every invitee, colleagues and outside guests alike.
 */
export async function syncEvent(cfg: GoogleConfig, f: FetchLike, m: SyncInput, nowMs: number): Promise<SyncResult> {
  const token = await accessToken(cfg, f, nowMs);
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const cal = `${cfg.apiBase}/calendars/${encodeURIComponent(cfg.calendarId)}/events`;
  const id = m.googleEventId ?? googleEventId(m.meetingId);
  const one = `${cal}/${encodeURIComponent(id)}`;

  if (m.status === "CANCELLED") {
    const res = await f(`${one}?sendUpdates=all`, { method: "DELETE", headers: auth });
    if (!res.ok && res.status !== 404 && res.status !== 410) throw classify(res.status, await res.text());
    return { googleEventId: m.googleEventId, meetUrl: m.meetUrl, cancelled: true };
  }

  const parse = async (res: { ok: boolean; status: number; text(): Promise<string> }) => {
    const text = await res.text();
    if (!res.ok) throw classify(res.status, text);
    return JSON.parse(text) as { id?: string; organizer?: { email?: string }; hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] } };
  };
  const patch = async (withMeet: boolean) => parse(await f(`${one}?conferenceDataVersion=1&sendUpdates=all`, { method: "PATCH", headers: auth, body: JSON.stringify(buildEventBody(m, { withMeet })) }));

  let ev: Awaited<ReturnType<typeof patch>>;
  if (m.googleEventId) {
    ev = await patch(!m.meetUrl);
  } else {
    const res = await f(`${cal}?conferenceDataVersion=1&sendUpdates=all`, { method: "POST", headers: auth, body: JSON.stringify({ id, ...buildEventBody(m, { withMeet: true }) }) });
    if (res.status === 409) ev = await patch(true); // an earlier try created it before the crash
    else ev = await parse(res);
  }
  let url = meetUrlOf(ev);
  if (!url) {
    // Google makes the Meet room asynchronously; one read usually has it.
    ev = await parse(await f(`${one}`, { method: "GET", headers: auth }));
    url = meetUrlOf(ev);
  }
  if (!url) throw new GoogleError("Google has not returned a Meet link yet", 202, true);
  return { googleEventId: ev.id ?? id, meetUrl: url, cancelled: false, organizerEmail: ev.organizer?.email?.toLowerCase() ?? null };
}
