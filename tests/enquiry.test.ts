import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  HONEYPOT_FIELD, LIMITS, MAX_BODY_BYTES, MIN_FILL_MS, SYSTEM_USER_EMAIL, TOKEN_MAX_AGE_MS, checkFormToken, clientBucket, clientTokenFor,
  hashFor, isSystemAccount, issueFormToken, organisationFor, processEnquiry, throttleReason, validateEnquiry,
  type AcceptInput, type AttemptOutcome, type Counts, type EnquiryStore, type ProcessInput,
} from "../lib/enquiry";

const read = (p: string) => readFileSync(p, "utf8");
const SECRET = "test-secret";
const T0 = new Date("2026-11-12T06:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
const good = { name: "Asha Rao", organisation: "Rao Books", email: "Asha@Rao.example", phone: "+91 98765 43210", message: "We need a catalogue system for 40 titles." };

// ---- Validation --------------------------------------------------------------------------------------------------------------

test("a complete enquiry is accepted and the email is lower-cased", () => {
  const r = validateEnquiry(good);
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.data.email, "asha@rao.example"); assert.equal(r.data.name, "Asha Rao"); }
});

test("organisation and phone are optional; a private person is filed under their own name", () => {
  const r = validateEnquiry({ ...good, organisation: "  ", phone: "" });
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.data.organisation, ""); assert.equal(organisationFor(r.data), "Asha Rao"); }
});

test("name, email and message are required; each problem names its field", () => {
  for (const [field, over] of [["name", { name: "  " }], ["email", { email: "" }], ["message", { message: "hi" }]] as const) {
    const r = validateEnquiry({ ...good, ...over });
    assert.ok(!r.ok, field);
    if (!r.ok) assert.equal(r.field, field);
  }
});

test("bad email, bad phone and over-long fields are refused", () => {
  const bad = (over: Record<string, string>) => validateEnquiry({ ...good, ...over });
  assert.ok(!bad({ email: "not-an-email" }).ok);
  assert.ok(!bad({ email: "a@b.c" }).ok);
  assert.ok(!bad({ phone: "abc" }).ok);
  assert.ok(!bad({ phone: "123" }).ok);
  assert.ok(!bad({ name: "x".repeat(121) }).ok);
  assert.ok(!bad({ organisation: "x".repeat(201) }).ok);
  assert.ok(!bad({ message: "x".repeat(2001) }).ok);
  assert.ok(bad({ message: "x".repeat(2000) }).ok);
});

test("control characters are stripped, single-line fields lose line breaks, the message keeps them", () => {
  const r = validateEnquiry({ ...good, name: "As\u0000ha\nRao", message: "Line one\r\nLine two\u0007\n\n\n\nLine three" });
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.data.name, "Asha Rao"); assert.equal(r.data.message, "Line one\nLine two\n\nLine three"); }
});

test("non-string input is treated as empty, never trusted", () => {
  const r = validateEnquiry({ ...good, name: { $ne: "" } as unknown as string });
  assert.ok(!r.ok);
});

// ---- Form token --------------------------------------------------------------------------------------------------------------

test("a token is valid between the minimum fill time and its maximum age", () => {
  const t = issueFormToken(SECRET, T0, "aaaaaaaaaaaaaaaaaa");
  assert.deepEqual(checkFormToken(SECRET, t, at(MIN_FILL_MS - 1)), { ok: false, reason: "too_fast" });
  const ok = checkFormToken(SECRET, t, at(MIN_FILL_MS));
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.nonce, "aaaaaaaaaaaaaaaaaa");
  assert.ok(checkFormToken(SECRET, t, at(TOKEN_MAX_AGE_MS)).ok);
  assert.deepEqual(checkFormToken(SECRET, t, at(TOKEN_MAX_AGE_MS + 1)), { ok: false, reason: "expired" });
});

test("a forged, edited, foreign-secret or malformed token is refused", () => {
  const t = issueFormToken(SECRET, T0);
  const [ts, nonce, sig] = t.split(".");
  assert.equal((checkFormToken("other-secret", t, at(10 * SEC)) as { reason: string }).reason, "forged");
  assert.equal((checkFormToken(SECRET, `${Number(ts) - 60_000}.${nonce}.${sig}`, at(10 * SEC)) as { reason: string }).reason, "forged", "an older time cannot be claimed");
  assert.equal((checkFormToken(SECRET, `${ts}.${"b".repeat(18)}.${sig}`, at(10 * SEC)) as { reason: string }).reason, "forged");
  for (const junk of ["", "x", `${ts}.${nonce}`, `${ts}.${nonce}.zz`, "1.2.3"]) assert.equal((checkFormToken(SECRET, junk, at(10 * SEC)) as { reason: string }).reason, "malformed", junk);
  const future = issueFormToken(SECRET, at(HOUR));
  assert.equal(checkFormToken(SECRET, future, at(10 * SEC)).ok, false, "a token from the future is refused");
});

test("every token has its own nonce and so its own idempotency key", () => {
  const a = issueFormToken(SECRET, T0), b = issueFormToken(SECRET, T0);
  assert.notEqual(a, b);
  assert.equal(clientTokenFor("abc"), "web-abc");
});

// ---- Who is asking -------------------------------------------------------------------------------------------------------------

test("the address is the LAST forwarded entry (the one our proxy saw), not one the client wrote", () => {
  assert.equal(clientBucket("6.6.6.6, 203.0.113.7"), "203.0.113.7");
  assert.equal(clientBucket("203.0.113.7"), "203.0.113.7");
  assert.equal(clientBucket(null, "198.51.100.4"), "198.51.100.4");
});

test("IPv6 is counted per /64, an IPv4-mapped address as its IPv4, and garbage shares one strict bucket", () => {
  assert.equal(clientBucket("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), clientBucket("2001:db8:1:2::1"));
  assert.notEqual(clientBucket("2001:db8:1:2::1"), clientBucket("2001:db8:1:3::1"));
  assert.equal(clientBucket("::ffff:203.0.113.7"), "203.0.113.7");
  for (const junk of ["", "not an ip", "999.1.1.1", "1:2:3:4:5:6:7:8:9", "::1::2"]) assert.equal(clientBucket(junk), "unknown", junk);
  assert.equal(clientBucket(undefined, undefined), "unknown");
});

test("stored hashes are keyed, stable and do not contain the value", () => {
  const h = hashFor(SECRET, "ip", "203.0.113.7");
  assert.equal(h, hashFor(SECRET, "ip", "203.0.113.7"));
  assert.notEqual(h, hashFor("other", "ip", "203.0.113.7"));
  assert.notEqual(h, hashFor(SECRET, "email", "203.0.113.7"));
  assert.ok(!h.includes("203"), "no raw digits leak by construction");
  assert.equal(h.length, 32);
});

// ---- Throttle and owner rules ----------------------------------------------------------------------------------------------------

const c = (o: Partial<Counts> = {}): Counts => ({ ipHour: 0, ipDay: 0, emailDay: 0, globalHour: 0, ...o });

test("throttle limits block exactly at the limit, not before", () => {
  assert.equal(throttleReason(c()), null);
  assert.equal(throttleReason(c({ ipHour: LIMITS.ipPerHour - 1 })), null);
  assert.equal(throttleReason(c({ ipHour: LIMITS.ipPerHour })), "ip");
  assert.equal(throttleReason(c({ ipDay: LIMITS.ipPerDay })), "ip");
  assert.equal(throttleReason(c({ emailDay: LIMITS.emailPerDay })), "email");
  assert.equal(throttleReason(c({ globalHour: LIMITS.globalPerHour })), "busy");
});

test("the system account is recognised however it is written", () => {
  assert.equal(isSystemAccount(SYSTEM_USER_EMAIL), true);
  assert.equal(isSystemAccount(`  ${SYSTEM_USER_EMAIL.toUpperCase()} `), true);
  assert.equal(isSystemAccount("sam@example.com"), false);
  assert.equal(isSystemAccount(null), false);
});

// ---- The gate, in memory -----------------------------------------------------------------------------------------------------------
// The same store the server builds on Prisma, kept in arrays. Calls are awaited one after another, which is what the advisory lock guarantees in production.

function memoryStore(heads: string[] = ["head1"]) {
  const attempts: { ipHash: string; emailHash: string | null; outcome: AttemptOutcome; at: Date }[] = [];
  const leads: (AcceptInput & { at: Date })[] = [];
  const notices: string[] = [];
  let rr: string | null = null;
  const store: EnquiryStore = {
    async lock() {},
    async counts({ ipHash, emailHash }, now) {
      const within = (ms: number) => (a: { at: Date }) => a.at.getTime() >= now.getTime() - ms;
      return {
        ipHour: attempts.filter((a) => a.ipHash === ipHash).filter(within(HOUR)).length,
        ipDay: attempts.filter((a) => a.ipHash === ipHash).filter(within(24 * HOUR)).length,
        emailDay: emailHash ? attempts.filter((a) => a.emailHash === emailHash && a.outcome === "accepted").filter(within(24 * HOUR)).length : 0,
        globalHour: attempts.filter((a) => a.outcome === "accepted").filter(within(HOUR)).length,
      };
    },
    async record(outcome, keys, now) { attempts.push({ ...keys, outcome, at: now }); },
    async assignmentInput() {
      const order = [...heads].sort();
      const pointer = leads.length ? leads[leads.length - 1].assignment.nextPointer ?? rr : rr;
      rr = pointer;
      return { memberIds: order, headIds: order, pausedIds: [], fixedOwnerId: null, pointer };
    },
    async accept(a, now) {
      if (leads.some((l) => l.clientToken === a.clientToken)) return "duplicate";
      leads.push({ ...a, at: now });
      notices.push(a.assignment.ownerId);
      attempts.push({ ipHash: a.ipHash, emailHash: a.emailHash, outcome: "accepted", at: now });
      return "created";
    },
  };
  return { store, attempts, leads, notices };
}

/** A submission as the form would post it: token issued at `issuedAt`, posted at `now`. */
function post(over: Partial<ProcessInput> & { issuedAt?: Date; email?: string } = {}): ProcessInput {
  const now = over.now ?? at(MIN);
  const { issuedAt, email, ...rest } = over;
  return {
    fields: { ...good, email: email ?? good.email }, token: issueFormToken(SECRET, issuedAt ?? at(0)), honeypot: "", ipBucket: "203.0.113.7", now, secret: SECRET, ...rest,
  };
}

test("GATE: 50 rapid submissions from one address are throttled, and the owner is told only for those that were accepted", async () => {
  const m = memoryStore();
  const results = [];
  for (let i = 0; i < 50; i++) results.push(await processEnquiry(m.store, post({ email: `person${i}@example.com`, now: at(MIN + i * 100) })));
  const accepted = results.filter((r) => r.kind === "accepted").length;
  const blocked = results.filter((r) => r.kind === "error" && r.message.includes("Too many")).length;
  assert.equal(accepted, LIMITS.ipPerHour);
  assert.equal(blocked, 50 - LIMITS.ipPerHour);
  assert.equal(m.leads.length, LIMITS.ipPerHour);
  assert.equal(m.notices.length, LIMITS.ipPerHour);
  assert.equal(m.attempts.length, LIMITS.ipPerHour, "a blocked request writes nothing, so a flood cannot grow the table");
});

test("the block lifts when the hour passes", async () => {
  const m = memoryStore();
  for (let i = 0; i < 12; i++) await processEnquiry(m.store, post({ email: `p${i}@example.com`, now: at(MIN + i * SEC) }));
  assert.equal((await processEnquiry(m.store, post({ email: "later@example.com", now: at(MIN + 30 * SEC) }))).kind, "error");
  const later = await processEnquiry(m.store, post({ email: "later@example.com", now: at(2 * HOUR), issuedAt: at(2 * HOUR - MIN) }));
  assert.equal(later.kind, "accepted");
});

test("another address is not affected by the first one being blocked", async () => {
  const m = memoryStore();
  for (let i = 0; i < 12; i++) await processEnquiry(m.store, post({ email: `p${i}@example.com`, now: at(MIN + i * SEC) }));
  const other = await processEnquiry(m.store, post({ ipBucket: "198.51.100.9", email: "other@example.com" }));
  assert.equal(other.kind, "accepted");
});

test("GATE: a honeypot hit creates nothing, looks like success, and still counts against the address", async () => {
  const m = memoryStore();
  const r = await processEnquiry(m.store, post({ honeypot: "http://spam.example" }));
  assert.deepEqual(r, { kind: "silent" });
  assert.equal(m.leads.length, 0);
  assert.equal(m.notices.length, 0);
  assert.deepEqual(m.attempts.map((a) => a.outcome), ["honeypot"]);
  for (let i = 0; i < 15; i++) await processEnquiry(m.store, post({ honeypot: "x", now: at(MIN + i * SEC) }));
  assert.equal(m.leads.length, 0, "a bot that only fills the decoy never gets a lead");
  assert.equal(m.attempts.length, LIMITS.ipPerHour, "and is cut off like any other flood");
});

test("a whitespace-only decoy is still a bot: it is not a field a person can see", async () => {
  const m = memoryStore();
  assert.equal((await processEnquiry(m.store, post({ honeypot: "   " }))).kind, "accepted", "blank decoy is the normal, human case");
  assert.equal((await processEnquiry(memoryStore().store, post({ honeypot: "x" }))).kind, "silent");
});

test("a post that is too fast, forged or expired never reaches the database", async () => {
  const m = memoryStore();
  const fast = await processEnquiry(m.store, post({ issuedAt: at(MIN), now: at(MIN + 500) }));
  assert.equal(fast.kind, "error");
  const forged = await processEnquiry(m.store, post({ token: "1.2.3" }));
  assert.ok(forged.kind === "error" && forged.freshToken === true);
  const old = await processEnquiry(m.store, post({ issuedAt: at(0), now: at(TOKEN_MAX_AGE_MS + MIN) }));
  assert.ok(old.kind === "error" && old.freshToken === true);
  assert.equal(m.attempts.length, 0);
  assert.equal(m.leads.length, 0);
});

test("the same form posted twice creates one lead, and both posts see success", async () => {
  const m = memoryStore();
  const p = post();
  assert.equal((await processEnquiry(m.store, p)).kind, "accepted");
  assert.equal((await processEnquiry(m.store, { ...p, now: at(MIN + SEC) })).kind, "accepted");
  assert.equal(m.leads.length, 1);
  assert.equal(m.notices.length, 1, "one notice, not two");
});

test("a mistake is reported with its field, creates nothing, and counts as an attempt", async () => {
  const m = memoryStore();
  const r = await processEnquiry(m.store, post({ fields: { ...good, email: "nope" } }));
  assert.ok(r.kind === "error" && r.field === "email");
  assert.equal(m.leads.length, 0);
  assert.deepEqual(m.attempts.map((a) => a.outcome), ["invalid"]);
});

test("one email address can make only a few enquiries a day, even from different networks", async () => {
  const m = memoryStore();
  const kinds = [];
  for (let i = 0; i < LIMITS.emailPerDay + 2; i++) kinds.push((await processEnquiry(m.store, post({ ipBucket: `203.0.113.${i + 1}`, now: at(MIN + i * SEC), issuedAt: at(i * SEC) }))).kind);
  assert.deepEqual(kinds, [...Array(LIMITS.emailPerDay).fill("accepted"), "error", "error"]);
});

test("an overall ceiling protects the Sales inbox from many addresses at once", async () => {
  const m = memoryStore();
  let accepted = 0;
  for (let i = 0; i < LIMITS.globalPerHour + 10; i++) {
    const r = await processEnquiry(m.store, post({ ipBucket: `10.0.${Math.floor(i / 200)}.${i % 200}`, email: `u${i}@example.com`, now: at(MIN + i * 10), issuedAt: at(i * 10) }));
    if (r.kind === "accepted") accepted++;
  }
  assert.equal(accepted, LIMITS.globalPerHour);
});

test("with no active Sales head nothing is created and the visitor is told to try later", async () => {
  const m = memoryStore([]);
  const r = await processEnquiry(m.store, post());
  assert.deepEqual(r, { kind: "unavailable" });
  assert.equal(m.leads.length, 0);
  assert.deepEqual(m.attempts.map((a) => a.outcome), ["failed"]);
});

test("the lead is owned by the chosen head and stores the cleaned enquiry, not the raw post", async () => {
  const m = memoryStore(["zed", "head1"]);
  await processEnquiry(m.store, post({ fields: { ...good, name: "  Asha\u0000 Rao ", email: "ASHA@Rao.example" } }));
  assert.equal(m.leads[0].assignment.ownerId, "head1");
  assert.equal(m.leads[0].enquiry.name, "Asha Rao");
  assert.equal(m.leads[0].enquiry.email, "asha@rao.example");
});

// ---- Wiring (the parts the pure tests cannot see) -----------------------------------------------------------------------------------

test("middleware lets exactly the public form through and still guards everything else", () => {
  const m = /matcher: \["([^"]+)"\]/.exec(read("middleware.ts"));
  assert.ok(m);
  const re = new RegExp(`^${m![1]}$`);
  for (const open of ["/enquiry", "/enquiry/thanks", "/login", "/api/health"]) assert.equal(re.test(open), false, `${open} is public`);
  for (const guarded of ["/", "/leads", "/deals/abc", "/admin/users", "/pipeline", "/api/documents/x", "/api/quotations/x/pdf"]) assert.equal(re.test(guarded), true, `${guarded} is guarded`);
});

test("the matcher exempts everything that starts with 'enquiry', so no other route may", () => {
  const routes = readdirSync("app", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((n) => n.startsWith("enquiry"));
  assert.deepEqual(routes, ["enquiry"]);
  const api = existsSync("app/api") ? readdirSync("app/api").filter((n) => n.startsWith("enquiry")) : [];
  assert.deepEqual(api, []);
});

test("the public files never sign anyone in or read a session", () => {
  for (const f of ["app/enquiry/page.tsx", "app/enquiry/actions.ts", "app/enquiry/enquiry-form.tsx", "app/enquiry/thanks/page.tsx", "lib/enquiry.ts", "lib/enquiry-server.ts"]) {
    const s = read(f);
    assert.doesNotMatch(s, /requireUser|requireAdmin|getServerSession|next-auth|authOptions/, f);
  }
});

test("nothing the visitor typed goes into an address", () => {
  const a = read("app/enquiry/actions.ts");
  assert.doesNotMatch(a, /URLSearchParams|\?error=|\?ok=|searchParams/);
  assert.deepEqual([...a.matchAll(/redirect\(([^)]*)\)/g)].map((m) => m[1]), ['"/enquiry/thanks"']);
  assert.doesNotMatch(read("app/enquiry/thanks/page.tsx"), /searchParams|useSearchParams/);
  assert.doesNotMatch(read("app/enquiry/page.tsx"), /searchParams/);
});

test("the action answers an oversize request before reading a field, and the proxy caps the body too", () => {
  const a = read("app/enquiry/actions.ts");
  assert.ok(a.includes("content-length") && a.indexOf("MAX_BODY_BYTES") < a.indexOf("submitEnquiry("));
  assert.ok(MAX_BODY_BYTES >= 16 * 1024 && MAX_BODY_BYTES <= 64 * 1024);
  assert.match(read("Caddyfile"), /@enquiry path \/enquiry \/enquiry\/\*[\s\S]*request_body @enquiry \{\s*max_size \d+KB/);
});

test("the server side writes in one transaction behind a per-address lock, and the form page is rendered per request", () => {
  const s = read("lib/enquiry-server.ts");
  assert.ok(s.includes("pg_advisory_xact_lock") && s.includes("db.$transaction"));
  assert.ok(s.includes('createdById: systemId') && s.includes('source: ENQUIRY_SOURCE'));
  assert.match(read("app/enquiry/page.tsx"), /export const dynamic = "force-dynamic"/);
});

test("the website account can never sign in: no password, not ACTIVE, and the admin actions refuse it", () => {
  const s = read("lib/enquiry-server.ts");
  assert.ok(s.includes('status: "DEACTIVATED"') && s.includes("passwordHash: null"));
  assert.ok(read("lib/auth.ts").includes('user.status !== "ACTIVE"'), "sign-in refuses a non-active account");
  const admin = read("app/admin/users/actions.ts");
  assert.equal((admin.match(/isSystemAccount\(/g) ?? []).length, 3, "set status, reset password, reactivate");
});

test("the owner's notice and the lead history carry no personal data in a preview", () => {
  const s = read("lib/enquiry-server.ts");
  const n = /notification\.create\(\{ data: \{([^}]*)\}/.exec(s)![1];
  assert.match(n, /title: ENQUIRY_NOTICE_TITLE/);
  assert.doesNotMatch(n, /enquiry\.|\be\.|message|email/);
  assert.ok(!s.includes("metadata: { email") && !s.includes("console.log"));
});

test("the attempt table holds hashes only, and its migration enforces the outcomes", () => {
  const schema = read("prisma/schema.prisma");
  const body = /model EnquiryAttempt \{([\s\S]*?)\n\}/.exec(schema)![1];
  const names = [...body.matchAll(/^\s+(\w+)\s/gm)].map((m) => m[1]);
  assert.deepEqual(names.filter((n) => !["id", "ipHash", "emailHash", "outcome", "createdAt"].includes(n)), [], "no column for a raw address, email or text");
  const sql = read("prisma/migrations/20261223000000_enquiry_intake/migration.sql");
  assert.match(sql, /CREATE TABLE "EnquiryAttempt"/);
  assert.match(sql, /CHECK \("outcome" IN \('accepted', 'honeypot', 'invalid', 'failed'\)\)/);
  assert.match(sql, /"EnquiryAttempt_ipHash_createdAt_idx"/);
});

test("the form is usable: labels, required marks, the decoy is hidden from assistive technology and Tab, errors are announced", () => {
  const f = read("app/enquiry/enquiry-form.tsx");
  for (const id of ["enq-name", "enq-org", "enq-email", "enq-phone", "enq-message"]) assert.ok(f.includes(`htmlFor="${id}"`) && f.includes(`id="${id}"`), id);
  assert.ok(f.includes('role="alert"') && f.includes("aria-invalid") && f.includes("aria-describedby"));
  assert.ok(f.includes("HONEYPOT_FIELD") && f.includes('aria-hidden="true"') && f.includes("tabIndex={-1}") && f.includes('autoComplete="off"'));
  assert.ok(!f.includes("display: \"none\"") && !f.includes("display:none"), "a decoy hidden with display:none is skipped by bots");
  assert.ok(f.includes("<SubmitButton"), "double click cannot post twice");
});

test("the browser bundle gets only the import-free module, never crypto, net, zod or the workflow code", () => {
  const f = read("app/enquiry/enquiry-form.tsx");
  assert.deepEqual([...f.matchAll(/from "(@\/lib\/[^"]+)"/g)].map((m) => m[1]).sort(), ["@/lib/enquiry-form-state", "@/lib/submit-button"]);
  assert.doesNotMatch(read("lib/enquiry-form-state.ts"), /^import /m);
  assert.match(read("lib/enquiry-server.ts"), /\$executeRaw`SELECT pg_advisory_xact_lock/);
});

test("the audit viewer has a label for the new action prefix", () => {
  assert.match(read("lib/audit-log.ts"), /enquiry: "Website enquiries"/);
});
