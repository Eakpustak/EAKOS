import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  bucketOf, canAccessMeeting, canCancelMeeting, canCompleteMeeting, canEditMeeting, canManageMeeting, canMarkMissed, canRespond, diffPeople, formatMeetingRange,
  meetingChanges, needsOutcome, parseGuestEmails, parseLocalDateTime, reminderDue, syncBackoffMs, syncDue, syncGaveUp, toLocalInput, validateMeeting, validateOutcome,
  MAX_SYNC_ATTEMPTS, type MeetingForm,
} from "../lib/meetings";
import { buildEventBody, googleEventId, loadGoogleConfig, resetTokenCache, signJwt, syncEvent, type FetchLike } from "../lib/google-calendar";
import { meetingItems } from "../lib/my-work";

const IST = "Asia/Kolkata", NY = "America/New_York";
const now = new Date("2026-11-12T06:00:00Z");
const form = (o: Partial<MeetingForm> = {}): MeetingForm => ({ title: "Kick-off", agenda: "", start: "2026-11-13T15:30", durationMinutes: "30", guests: "", colleagueIds: ["u2"], ...o });

test("local time is read in the company zone and stored in UTC", () => {
  assert.equal(parseLocalDateTime("2026-11-13T15:30", IST)!.toISOString(), "2026-11-13T10:00:00.000Z");
  assert.equal(toLocalInput(new Date("2026-11-13T10:00:00Z"), IST), "2026-11-13T15:30");
});
test("daylight saving: a time that does not exist is refused; one that repeats takes the first", () => {
  assert.equal(parseLocalDateTime("2027-03-14T02:30", NY), null);
  assert.equal(parseLocalDateTime("2027-11-07T01:30", NY)!.toISOString(), "2027-11-07T05:30:00.000Z");
  assert.equal(parseLocalDateTime("2026-02-31T10:00", IST), null);
  assert.equal(parseLocalDateTime("tomorrow", IST), null);
});
test("validation: title, length, past, horizon, people", () => {
  assert.equal(validateMeeting(form(), now, IST).ok, true);
  assert.equal(validateMeeting(form({ title: "  " }), now, IST).ok, false);
  assert.equal(validateMeeting(form({ durationMinutes: "2" }), now, IST).ok, false);
  assert.equal(validateMeeting(form({ durationMinutes: "600" }), now, IST).ok, false);
  assert.equal(validateMeeting(form({ start: "2026-11-12T09:00" }), now, IST).ok, false, "already passed (11:30 IST was 06:00Z... 09:00 IST is 03:30Z)");
  assert.equal(validateMeeting(form({ start: "2028-01-01T10:00" }), now, IST).ok, false);
  assert.equal(validateMeeting(form({ colleagueIds: [], guests: "" }), now, IST).ok, false, "nobody invited");
  assert.equal(validateMeeting(form({ colleagueIds: [], guests: "a@client.com" }), now, IST).ok, true);
  assert.equal(validateMeeting(form({ colleagueIds: [], guests: "" }), now, IST, { isEdit: true }).ok, true);
  const v = validateMeeting(form({ start: "2026-11-13T15:30", durationMinutes: "90" }), now, IST);
  assert.ok(v.ok && v.value.endsAt.getTime() - v.value.startsAt.getTime() === 90 * 60_000);
});
test("guest emails: lower-cased, de-duplicated, bad ones named, capped", () => {
  const r = parseGuestEmails("A@Client.com, a@client.com;b@client.com\nc@x.io");
  assert.ok(r.ok && r.value.map((x) => x.email).join() === "a@client.com,b@client.com,c@x.io");
  const bad = parseGuestEmails("ok@x.io nope");
  assert.ok(!bad.ok && bad.error.includes("nope"));
  assert.equal(parseGuestEmails(Array.from({ length: 11 }, (_, i) => `g${i}@x.io`).join(" ")).ok, false);
});
test("outcome is required to complete, optional for missed", () => {
  assert.equal(validateOutcome(" ", true).ok, false);
  assert.deepEqual(validateOutcome(" ", false), { ok: true, value: null });
});

const m = { organizerId: "org", participants: [{ userId: "org" }, { userId: "u2" }, { userId: null }] };
test("access: organizer and invited colleagues only; only the organizer manages; a colleague answers for themselves", () => {
  assert.equal(canAccessMeeting({ id: "org" }, m), true);
  assert.equal(canAccessMeeting({ id: "u2" }, m), true);
  assert.equal(canAccessMeeting({ id: "x" }, m), false);
  assert.equal(canManageMeeting({ id: "u2" }, m), false);
  assert.equal(canManageMeeting({ id: "org" }, m), true);
  assert.equal(canRespond({ id: "u2" }, m), true);
  assert.equal(canRespond({ id: "org" }, m), false, "organizer never answers for others or themselves");
  assert.equal(canRespond({ id: "x" }, m), false);
});
test("lifecycle: edit only before the end; complete only after the start; missed only after the end; nothing closes by itself", () => {
  const mk = (status: string, s: string, e: string) => ({ status, startsAt: new Date(s), endsAt: new Date(e) });
  const future = mk("SCHEDULED", "2026-11-13T10:00Z", "2026-11-13T11:00Z"), running = mk("SCHEDULED", "2026-11-12T05:30Z", "2026-11-12T06:30Z"), ended = mk("SCHEDULED", "2026-11-12T04:00Z", "2026-11-12T05:00Z");
  assert.deepEqual([canEditMeeting(future, now), canEditMeeting(running, now), canEditMeeting(ended, now)], [true, true, false]);
  assert.deepEqual([canCompleteMeeting(future, now), canCompleteMeeting(running, now), canCompleteMeeting(ended, now)], [false, true, true]);
  assert.deepEqual([canMarkMissed(future, now), canMarkMissed(running, now), canMarkMissed(ended, now)], [false, false, true]);
  assert.equal(canCancelMeeting(ended), true);
  assert.equal(needsOutcome(ended, now), true);
  assert.deepEqual([bucketOf(future, now), bucketOf(running, now), bucketOf(ended, now), bucketOf({ ...ended, status: "COMPLETED" }, now)], ["upcoming", "now", "needs_outcome", "past"]);
  for (const s of ["COMPLETED", "CANCELLED", "MISSED"]) { const c = { ...ended, status: s }; assert.equal(canEditMeeting(c, now) || canCancelMeeting(c) || canCompleteMeeting(c, now) || canMarkMissed(c, now), false, s); }
});
test("changes and people diff", () => {
  const a = { title: "A", agenda: null, startsAt: new Date("2026-11-13T10:00Z"), endsAt: new Date("2026-11-13T11:00Z") };
  assert.equal(meetingChanges(a, { ...a }).any, false);
  assert.equal(meetingChanges(a, { ...a, agenda: "" }).any, false, "null and empty agenda are the same");
  assert.equal(meetingChanges(a, { ...a, startsAt: new Date("2026-11-13T10:30Z") }).time, true);
  assert.deepEqual(diffPeople([{ email: "A@x.io" }, { email: "b@x.io" }], [{ email: "a@x.io" }, { email: "c@x.io" }]), { added: ["c@x.io"], removed: ["b@x.io"], kept: ["a@x.io"] });
});
test("reminder: once, inside the window, before the start", () => {
  const base = { status: "SCHEDULED", startsAt: new Date("2026-11-12T06:20:00Z"), endsAt: new Date("2026-11-12T07:00:00Z"), reminderSentAt: null };
  assert.equal(reminderDue(base, now, 30), true);
  assert.equal(reminderDue({ ...base, reminderSentAt: now }, now, 30), false);
  assert.equal(reminderDue({ ...base, startsAt: new Date("2026-11-12T08:00:00Z") }, now, 30), false);
  assert.equal(reminderDue({ ...base, startsAt: new Date("2026-11-12T05:59:00Z") }, now, 30), false);
  assert.equal(reminderDue({ ...base, status: "CANCELLED" }, now, 30), false);
});
test("sync schedule: back-off doubles to a cap; stops after the last try", () => {
  assert.deepEqual([1, 2, 3, 20].map(syncBackoffMs), [60_000, 120_000, 240_000, 3_600_000]);
  const s = { version: 2, syncedVersion: 1, syncAttempts: 0, syncAttemptedAt: null as Date | null };
  assert.equal(syncDue(s, now), true);
  assert.equal(syncDue({ ...s, syncedVersion: 2 }, now), false);
  assert.equal(syncDue({ ...s, syncAttempts: 1, syncAttemptedAt: new Date(now.getTime() - 30_000) }, now), false, "still backing off");
  assert.equal(syncDue({ ...s, syncAttempts: 1, syncAttemptedAt: new Date(now.getTime() - 61_000) }, now), true);
  assert.equal(syncDue({ ...s, syncAttempts: MAX_SYNC_ATTEMPTS }, now), false);
  assert.equal(syncGaveUp({ ...s, syncAttempts: MAX_SYNC_ATTEMPTS }), true);
});
test("range wording uses the company zone", () => {
  assert.equal(formatMeetingRange(new Date("2026-11-13T10:00Z"), new Date("2026-11-13T10:30Z"), IST), "Fri, 13 Nov 2026, 15:30 to 16:00");
});

// ---- Google: against a fake ----------------------------------------------------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const cfg = loadGoogleConfig({ GOOGLE_SERVICE_ACCOUNT_EMAIL: "svc@p.iam.gserviceaccount.com", GOOGLE_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"), GOOGLE_CALENDAR_USER: "meetings@co.com" })! as Extract<NonNullable<ReturnType<typeof loadGoogleConfig>>, { mode: "service" }>;
const oauthCfg = loadGoogleConfig({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", GOOGLE_REFRESH_TOKEN: "1//refresh", GOOGLE_ACCOUNT_EMAIL: "me@gmail.com" })!;
const input = { meetingId: "cm1abc", title: "Kick-off", agenda: "Scope", startsAt: new Date("2026-11-13T10:00Z"), endsAt: new Date("2026-11-13T10:30Z"), timeZone: IST, attendees: [{ email: "a@co.com", name: "A" }, { email: "c@client.com", name: "c" }], portalUrl: "https://w.co/meetings/cm1abc", status: "SCHEDULED", googleEventId: null, meetUrl: null };
type Call = { url: string; method: string; body?: string };
function fake(handler: (c: Call) => { status: number; json?: unknown }) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init) => {
    const c = { url, method: init?.method ?? "GET", body: init?.body }; calls.push(c);
    const r = c.url.includes("oauth2") ? { status: 200, json: { access_token: "tok", expires_in: 3600 } } : handler(c);
    return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.json ?? {}) };
  };
  return { f, calls };
}
test("config is off unless all three settings exist; the key's \\n are restored", () => {
  assert.equal(loadGoogleConfig({}), null);
  assert.equal(loadGoogleConfig({ GOOGLE_SERVICE_ACCOUNT_EMAIL: "a", GOOGLE_PRIVATE_KEY: "k" }), null);
  assert.ok(cfg.privateKey.includes("\n"));
});
test("Gmail OAuth: config reads the three settings and wins over a service account", () => {
  assert.equal(oauthCfg.mode, "oauth");
  assert.equal(loadGoogleConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" }), null);
  assert.equal(loadGoogleConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", GOOGLE_REFRESH_TOKEN: "c", GOOGLE_SERVICE_ACCOUNT_EMAIL: "x", GOOGLE_PRIVATE_KEY: "k", GOOGLE_CALENDAR_USER: "u" })!.mode, "oauth");
});
test("Gmail OAuth: exchanges the refresh token, creates the event with Meet, never signs a JWT", async () => {
  resetTokenCache();
  const { f, calls } = fake(() => ({ status: 200, json: { id: "evt", hangoutLink: "https://meet.google.com/abc-defg-hij" } }));
  const r = await syncEvent(oauthCfg, f, input, 1_000);
  assert.equal(r.meetUrl, "https://meet.google.com/abc-defg-hij");
  const tok = calls.find((c) => c.url.includes("oauth2"))!;
  const p = new URLSearchParams(tok.body!);
  assert.equal(p.get("grant_type"), "refresh_token"); assert.equal(p.get("refresh_token"), "1//refresh"); assert.equal(p.get("client_id"), "cid");
  assert.equal(p.get("assertion"), null);
});
test("Gmail OAuth: an expired or revoked refresh token is a clear, non-retryable error", async () => {
  resetTokenCache();
  const f: FetchLike = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }) });
  await assert.rejects(() => syncEvent(oauthCfg, f, input, 1_000), (e: any) => e.retryable === false && /invalid_grant/.test(e.message) && !/1\/\/refresh|sec/.test(e.message));
});
test("the JWT is RS256, names the delegated user and the calendar scope, and verifies", () => {
  const jwt = signJwt(cfg, 1_700_000_000), [h, c, sig] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(Buffer.from(c, "base64url").toString());
  assert.equal(claims.sub, "meetings@co.com"); assert.equal(claims.scope, "https://www.googleapis.com/auth/calendar.events"); assert.equal(claims.exp - claims.iat, 3600);
  assert.equal(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, "base64url")), true);
});
test("event id is stable, and only 0-9 a-f; body asks for Meet, invites everyone, and carries no deal data", () => {
  assert.equal(googleEventId("cm1abc"), googleEventId("cm1abc"));
  assert.match(googleEventId("cm1abc"), /^[0-9a-f]{40}$/);
  const b = buildEventBody(input, { withMeet: true }) as Record<string, any>;
  assert.equal(b.conferenceData.createRequest.conferenceSolutionKey.type, "hangoutsMeet");
  assert.deepEqual(b.attendees.map((a: any) => a.email), ["a@co.com", "c@client.com"]);
  assert.equal(b.guestsCanInviteOthers, false);
  assert.equal(b.start.dateTime, "2026-11-13T10:00:00.000Z");
  assert.equal("conferenceData" in (buildEventBody(input, { withMeet: false }) as object), false);
});
test("create: POST with the fixed id, Meet requested, invites sent; the Meet link comes back", async () => {
  resetTokenCache();
  const { f, calls } = fake(() => ({ status: 200, json: { id: "evt", hangoutLink: "https://meet.google.com/abc-defg-hij" } }));
  const r = await syncEvent(cfg, f, input, 1_000);
  assert.deepEqual(r, { googleEventId: "evt", meetUrl: "https://meet.google.com/abc-defg-hij", cancelled: false, organizerEmail: null });
  const post = calls.find((c) => c.method === "POST" && c.url.includes("/events"))!;
  assert.match(post.url, /conferenceDataVersion=1&sendUpdates=all/);
  assert.equal(JSON.parse(post.body!).id, googleEventId("cm1abc"));
});
test("a retry after a crash (409) patches the event that already exists", async () => {
  resetTokenCache();
  const { f, calls } = fake((c) => (c.method === "POST" ? { status: 409 } : { status: 200, json: { id: "evt", hangoutLink: "https://meet.google.com/x" } }));
  const r = await syncEvent(cfg, f, input, 1_000);
  assert.equal(r.meetUrl, "https://meet.google.com/x");
  assert.ok(calls.some((c) => c.method === "PATCH"));
});
test("update patches and does not ask for a second Meet room; cancel deletes and a missing event is fine", async () => {
  resetTokenCache();
  const a = fake(() => ({ status: 200, json: { id: "evt", hangoutLink: "https://meet.google.com/x" } }));
  await syncEvent(cfg, a.f, { ...input, googleEventId: "evt", meetUrl: "https://meet.google.com/x" }, 1_000);
  const patch = a.calls.find((c) => c.method === "PATCH")!;
  assert.equal("conferenceData" in JSON.parse(patch.body!), false);
  const b = fake(() => ({ status: 404 }));
  const r = await syncEvent(cfg, b.f, { ...input, status: "CANCELLED", googleEventId: "evt" }, 1_000);
  assert.equal(r.cancelled, true);
  assert.ok(b.calls.some((c) => c.method === "DELETE" && c.url.includes("sendUpdates=all")));
});
test("errors: 5xx and 429 are retryable, 403 is not, and no message contains a token or key", async () => {
  for (const [status, retry] of [[500, true], [429, true], [403, false], [400, false]] as const) {
    resetTokenCache();
    const { f } = fake(() => ({ status, json: { error: { message: "nope" } } }));
    await assert.rejects(() => syncEvent(cfg, f, input, 1_000), (e: any) => e.retryable === retry && !/tok|PRIVATE KEY/.test(e.message));
  }
  resetTokenCache();
  const { f } = fake(() => ({ status: 200, json: { id: "evt" } }));
  await assert.rejects(() => syncEvent(cfg, f, input, 1_000), (e: any) => e.retryable === true && /Meet link/.test(e.message));
});

test("My Work: organizer sees an ended meeting with no outcome; an invitee sees one needing an answer; closed ones never", () => {
  const mk = (o: object) => ({ id: "m", title: "T", status: "SCHEDULED", startsAt: new Date("2026-11-13T10:00Z"), endsAt: new Date("2026-11-13T11:00Z"), organizerId: "org", myResponse: null as string | null, ...o });
  assert.equal(meetingItems([mk({ startsAt: new Date("2026-11-12T04:00Z"), endsAt: new Date("2026-11-12T05:00Z") })], "org", now)[0].overdue, true);
  assert.equal(meetingItems([mk({ myResponse: "PENDING" })], "u2", now).length, 1);
  assert.equal(meetingItems([mk({ myResponse: "ACCEPTED" })], "u2", now).length, 0);
  assert.equal(meetingItems([mk({ status: "COMPLETED", startsAt: new Date("2026-11-12T04:00Z"), endsAt: new Date("2026-11-12T05:00Z") })], "org", now).length, 0);
});

test("source checks: actions gate on the server, in the right order, and the worker is started", () => {
  const a = readFileSync("app/meetings/actions.ts", "utf8");
  for (const fn of ["editMeeting", "cancelMeeting", "completeMeeting", "markMeetingMissed", "retryCalendar"]) {
    const body = a.slice(a.indexOf(`export async function ${fn}`));
    assert.ok(body.indexOf("canManageMeeting(") > 0 && body.indexOf("canManageMeeting(") < body.indexOf("$transaction") || fn === "retryCalendar", fn);
  }
  assert.match(a, /where: \{ meetingId: m\.id, userId: user\.id \}/, "RSVP changes only the viewer's own row");
  assert.match(a, /where: \{ id: m\.id, status: "SCHEDULED", version: m\.version \}/, "edit is guarded by status and version");
  assert.match(readFileSync("instrumentation.ts", "utf8"), /startMeetingWorker/);
  assert.match(readFileSync("prisma/migrations/20261224000000_meetings/migration.sql", "utf8"), /"endsAt" > "startsAt"/);
  assert.doesNotMatch(readFileSync("prisma/migrations/20261224000000_meetings/migration.sql", "utf8"), /DROP |DELETE FROM/i);
});

// ---- Slice 6.2: Connect Google account (OAuth code flow, PKCE, encrypted token) ----------------------------------------------------
import { seal, open, secretKey } from "../lib/secret-box";
import { buildAuthUrl, exchangeCode, loadOAuthClient, newPkce, readPending, signPending, stateMatches, revokeToken } from "../lib/google-oauth";
import { createHash } from "node:crypto";
const oc = loadOAuthClient({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", APP_URL: "https://eak.example.com/" })!;
test("secret box: round-trips, is random per value, rejects tampering and a different key, and refuses a placeholder key", () => {
  const k = secretKey({ NEXTAUTH_SECRET: "a-real-secret" });
  const a = seal("1//tok", k), b = seal("1//tok", k);
  assert.notEqual(a, b); assert.ok(!a.includes("1//tok"));
  assert.equal(open(a, k), "1//tok");
  assert.equal(open(a.slice(0, -2) + "xx", k), null);
  assert.equal(open(a, secretKey({ GOOGLE_TOKEN_KEY: "other" })), null);
  assert.throws(() => secretKey({ NEXTAUTH_SECRET: "change-me" }));
  assert.throws(() => secretKey({}));
});
test("OAuth client needs id, secret and APP_URL; redirect is /api/google/callback", () => {
  assert.equal(oc.redirectUri, "https://eak.example.com/api/google/callback");
  assert.equal(loadOAuthClient({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" }), null);
});
test("auth URL: code flow, offline + consent, least scopes, PKCE S256 challenge, state", () => {
  const { verifier, challenge } = newPkce();
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
  const u = new URL(buildAuthUrl(oc, "st8", challenge));
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const p = u.searchParams;
  assert.equal(p.get("response_type"), "code"); assert.equal(p.get("access_type"), "offline"); assert.equal(p.get("prompt"), "consent");
  assert.equal(p.get("state"), "st8"); assert.equal(p.get("code_challenge_method"), "S256"); assert.equal(p.get("code_challenge"), challenge);
  assert.equal(p.get("scope"), "openid email https://www.googleapis.com/auth/calendar.events");
  assert.equal(p.get("client_secret"), null);
});
test("pending cookie: valid, then rejected when tampered, expired, or signed with another secret; state compare is exact", () => {
  const c = signPending({ state: "s", verifier: "v", userId: "u1", exp: 5_000 }, "sec");
  assert.equal(readPending(c, "sec", 1_000)?.userId, "u1");
  assert.equal(readPending(c, "sec", 6_000), null);
  assert.equal(readPending(c, "other", 1_000), null);
  assert.equal(readPending(c.replace(/^./, "Z"), "sec", 1_000), null);
  assert.equal(readPending(undefined, "sec", 1_000), null);
  assert.equal(stateMatches("abc", "abc"), true); assert.equal(stateMatches("abd", "abc"), false); assert.equal(stateMatches(null, "abc"), false);
});
const idTok = (email: string) => `h.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.s`;
test("code exchange: sends the PKCE verifier and secret, returns refresh token and the account email", async () => {
  let sent = "";
  const f: FetchLike = async (_u, init) => { sent = init!.body!; return { ok: true, status: 200, text: async () => JSON.stringify({ refresh_token: "1//r", scope: "openid email https://www.googleapis.com/auth/calendar.events", id_token: idTok("Me@Gmail.com") }) }; };
  const t = await exchangeCode(oc, f, "code1", "ver1");
  assert.deepEqual(t, { refreshToken: "1//r", scope: "openid email https://www.googleapis.com/auth/calendar.events", email: "me@gmail.com" });
  const p = new URLSearchParams(sent);
  assert.equal(p.get("code_verifier"), "ver1"); assert.equal(p.get("grant_type"), "authorization_code"); assert.equal(p.get("redirect_uri"), oc.redirectUri);
});
test("code exchange: no refresh token, missing calendar scope, or a Google refusal are clear errors that never echo secrets", async () => {
  const mk = (status: number, j: unknown): FetchLike => async () => ({ ok: status < 400, status, text: async () => JSON.stringify(j) });
  await assert.rejects(() => exchangeCode(oc, mk(200, { scope: "x", id_token: idTok("a@b.c") }), "c", "v"), /refresh token/);
  await assert.rejects(() => exchangeCode(oc, mk(200, { refresh_token: "r", scope: "openid email", id_token: idTok("a@b.c") }), "c", "v"), /Calendar access/);
  await assert.rejects(() => exchangeCode(oc, mk(400, { error: "invalid_grant" }), "c", "v"), (e: any) => /invalid_grant/.test(e.message) && !/sec|c\b.*v/.test(e.message.replace(/invalid_grant|Google refused the sign-in/g, "")));
});
test("revoke is best effort and never throws", async () => {
  assert.equal(await revokeToken(async () => { throw new Error("net"); }, "t"), false);
  assert.equal(await revokeToken(async () => ({ ok: true, status: 200, text: async () => "" }), "t"), true);
});
test("source checks: connect/callback are admin-only, callback checks state and user, token is sealed before saving, page is admin-only", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const conn = read("app/api/google/connect/route.ts"), cb = read("app/api/google/callback/route.ts");
  for (const s of [conn, cb]) assert.match(s, /systemRole !== "ADMIN"/);
  assert.match(conn, /httpOnly: true/); assert.match(conn, /signPending/);
  assert.match(cb, /stateMatches/); assert.match(cb, /pending\.userId !== user\.id/); assert.match(cb, /seal\(t\.refreshToken/);
  assert.doesNotMatch(cb, /refreshToken: t\.refreshToken/);
  assert.match(read("app/admin/google/page.tsx"), /requireAdmin/);
  assert.doesNotMatch(read("app/admin/google/page.tsx"), /refreshTokenEnc/);
  assert.match(read("app/admin/google/actions.ts"), /requireAdmin/);
});

// ---- Slice 6.3: company-owned meetings (owner vs creator, admin manage, audit) ---------------------------------------------------
test("company-owned: creator or an administrator manages; a colleague or another user does not", () => {
  const m = { organizerId: "creator", participants: [{ userId: "creator" }, { userId: "u2" }] };
  assert.equal(canManageMeeting({ id: "creator" }, m), true);
  assert.equal(canManageMeeting({ id: "admin1", systemRole: "ADMIN" }, m), true);
  assert.equal(canManageMeeting({ id: "u2", systemRole: "MEMBER" }, m), false);
  assert.equal(canManageMeeting({ id: "x" }, m), false);
  assert.equal(canAccessMeeting({ id: "admin1", systemRole: "ADMIN" }, m), true);
  assert.equal(canAccessMeeting({ id: "x", systemRole: "MEMBER" }, m), false);
});
test("Google organizer email is read from Google's event, so it is what Google really says", async () => {
  resetTokenCache();
  const { f } = fake(() => ({ status: 200, json: { id: "evt", organizer: { email: "Company@Gmail.com" }, hangoutLink: "https://meet.google.com/a-b-c" } }));
  const r = await syncEvent(oauthCfg, f, input, 1_000);
  assert.equal(r.organizerEmail, "company@gmail.com");
});
test("source checks: owner and creator are both shown; an admin edit keeps the creator; actions audit who acted", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const page = read("app/meetings/[id]/page.tsx");
  assert.match(page, /Meeting owner/); assert.match(page, /Created by/); assert.match(page, /MEETING_OWNER_NAME/); assert.match(page, /actors\.get/);
  const act = read("app/meetings/actions.ts");
  const edit = act.slice(act.indexOf("export async function editMeeting"), act.indexOf("export async function cancelMeeting"));
  assert.match(edit, /creator\.id/); assert.doesNotMatch(edit, /email: user\.email\.toLowerCase\(\), name: user\.displayName/);
  assert.match(act, /onBehalfOfCreator/);
  assert.match(read("lib/meeting-sync-server.ts"), /googleOrganizerEmail/);
});

// ---- Slice 6.3: Sign in with Google ----------------------------------------------------------------------------------------------
import { buildSignInUrl, completeSignIn, hashTicket, loadSignInClient, newTicket, readSignInPending, signSignInPending, verifyIdToken, type Jwk } from "../lib/google-signin";
import { googleLoginError } from "../lib/account";
const sc = loadSignInClient({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", APP_URL: "https://eak.example.com" })!;
const kp = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...(kp.publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256" } as Jwk;
function idToken(over: Record<string, unknown> = {}, key = kp.privateKey, kid = "k1") {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString("base64url");
  const claims = { iss: "https://accounts.google.com", aud: "cid", exp: 2_000_000, iat: 1_000_000, nonce: "n1", sub: "sub-1", email: "Me@Gmail.com", email_verified: true, ...over };
  const b = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = createSign("RSA-SHA256").update(`${h}.${b}`).sign(key).toString("base64url");
  return `${h}.${b}.${sig}`;
}
const exp = { clientId: "cid", nonce: "n1", nowMs: 1_500_000_000 };
import { createSign } from "node:crypto";
test("sign-in: a valid ID token gives the Google sub and lowercased email", () => {
  assert.deepEqual(verifyIdToken(idToken(), [jwk], exp), { sub: "sub-1", email: "me@gmail.com" });
  assert.deepEqual(verifyIdToken(idToken({ iss: "accounts.google.com" }), [jwk], exp).sub, "sub-1");
});
test("sign-in: every bad ID token is refused (signature, key, issuer, audience, expiry, nonce, unverified email, algorithm)", () => {
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const cases: [string, string, RegExp][] = [
    ["forged signature", idToken({}, other), /bad signature/],
    ["unknown key id", idToken({}, kp.privateKey, "zz"), /unknown signing key/],
    ["wrong issuer", idToken({ iss: "https://evil.example" }), /issuer/],
    ["wrong audience", idToken({ aud: "someone-else" }), /audience/],
    ["expired", idToken({ exp: 1 }), /expired/],
    ["wrong nonce", idToken({ nonce: "other" }), /nonce/],
    ["no nonce", idToken({ nonce: undefined }), /nonce/],
    ["unverified email", idToken({ email_verified: false }), /not verified/],
    ["not a token", "abc", /malformed/],
  ];
  for (const [name, tok, re] of cases) assert.throws(() => verifyIdToken(tok, [jwk], exp), (e: any) => re.test(e.message) && e.retryable === false, name);
  const none = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  assert.throws(() => verifyIdToken(`${none}.${idToken().split(".")[1]}.`, [jwk], exp), /algorithm/);
});
test("sign-in: auth URL asks for identity only, with PKCE, state and nonce, and no offline access", () => {
  const u = new URL(buildSignInUrl(sc, "st", "no", "ch")).searchParams;
  assert.equal(u.get("scope"), "openid email"); assert.equal(u.get("nonce"), "no"); assert.equal(u.get("code_challenge_method"), "S256");
  assert.equal(u.get("redirect_uri"), "https://eak.example.com/api/google/signin-callback"); assert.equal(u.get("access_type"), null);
});
test("sign-in: code exchange fetches Google's keys, verifies the token, and a Google error is non-retryable", async () => {
  const tok = idToken();
  const f: FetchLike = async (url) => url.includes("/certs") ? { ok: true, status: 200, text: async () => JSON.stringify({ keys: [jwk] }) } : { ok: true, status: 200, text: async () => JSON.stringify({ id_token: tok }) };
  assert.equal((await completeSignIn(sc, f, "code", "ver", "n1", 1_500_000_000)).sub, "sub-1");
  const bad: FetchLike = async () => ({ ok: false, status: 400, text: async () => "{}" });
  await assert.rejects(() => completeSignIn(sc, bad, "c", "v", "n1", 1), (e: any) => e.retryable === false);
});
test("sign-in: pending cookie is signed, expires, and carries the link target; tickets are random and stored hashed", () => {
  const c = signSignInPending({ state: "s", nonce: "n", verifier: "v", mode: "link", userId: "u1", exp: 5_000 }, "k");
  assert.equal(readSignInPending(c, "k", 1_000)?.userId, "u1");
  assert.equal(readSignInPending(c, "k", 9_000), null); assert.equal(readSignInPending(c, "other", 1_000), null);
  const a = newTicket(), b = newTicket();
  assert.notEqual(a, b); assert.match(hashTicket(a), /^[0-9a-f]{64}$/); assert.notEqual(hashTicket(a), a);
  assert.equal(googleLoginError("unlinked")?.includes("link Google"), true); assert.equal(googleLoginError("<script>"), null);
});
test("source checks: sign-in never auto-links or registers, redeems tickets once, public routes are exempt only where intended", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const cb = read("app/api/google/signin-callback/route.ts");
  assert.match(cb, /findUnique\(\{ where: \{ googleSubject: who\.sub \}/);
  assert.doesNotMatch(cb, /user\.create|where: \{ email/);
  assert.match(cb, /pending\.mode === "link"/); assert.match(cb, /sid !== pending\.userId/);
  assert.match(read("lib/auth.ts"), /usedAt: null, expiresAt: \{ gt: new Date\(\) \}/);
  assert.match(read("middleware.ts"), /api\/google\/signin\|api\/google\/status/);
  assert.doesNotMatch(read("middleware.ts"), /api\/google\/callback|api\/google\/connect/);
  assert.doesNotMatch(read("app/login/page.tsx"), /google-signin"/); // node:crypto must not reach the browser bundle
  assert.match(read("app/settings/actions.ts"), /Set a password first/);
});
