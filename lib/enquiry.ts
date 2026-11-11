import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { validEmail, validPhone } from "./leads";
import { FIELD_MAX, type Enquiry } from "./enquiry-form-state";
import { chooseOwner, type AssignInput, type Assignment } from "./enquiry-assign";

/**
 * V3 slice 5.1: the public enquiry form (docs/V3-Phases.md Phase 5). Pure: no database, no session, no Next. Everything that decides
 * what happens to a submission lives here, so the gate ("50 rapid submissions from one address are throttled; a honeypot hit creates
 * nothing") is tested without a database. `processEnquiry` talks to the outside only through `EnquiryStore`; `enquiry-server.ts`
 * implements it on Prisma, the tests implement it in memory.
 *
 * UNCONFIRMED by stakeholders (listed in MEMORY section 82): every number in LIMITS and the owner rule.
 */

export const ENQUIRY_SOURCE = "Website";
/** The account that owns the CREATION of website leads. It can never sign in: no password, status DEACTIVATED, and the admin actions refuse it. */
export const SYSTEM_USER_EMAIL = "website-enquiries@system.invalid";
export const SYSTEM_USER_NAME = "Website enquiries";
export const isSystemAccount = (email: string | null | undefined): boolean => (email ?? "").trim().toLowerCase() === SYSTEM_USER_EMAIL;

/** The decoy field's name (client-safe constants live in enquiry-form-state.ts; re-exported here so server code and tests import from one place). It is not a word bots look for, and password managers do not fill it. */
export { HONEYPOT_FIELD, FIELD_MAX, EMPTY_VALUES, INITIAL_FORM_STATE, type Enquiry, type EnquiryFormState } from "./enquiry-form-state";
export const MIN_FILL_MS = 3_000;
export const TOKEN_MAX_AGE_MS = 12 * 3_600_000;
/** Upper bound on a whole request, checked from Content-Length in the action and by Caddy (see Caddyfile). Fields add up to about 11 KB at their limits. */
export const MAX_BODY_BYTES = 24 * 1024;
export const ATTEMPT_RETENTION_MS = 7 * 86_400_000;

export const MESSAGE_MIN = 5;

/** Attempts BEFORE this one that are allowed in the window. ipHour/ipDay count every recorded attempt; emailDay and globalHour count accepted ones. */
export const LIMITS = { ipPerHour: 10, ipPerDay: 30, emailPerDay: 3, globalPerHour: 60 } as const;
export type Limits = { ipPerHour: number; ipPerDay: number; emailPerDay: number; globalPerHour: number };
export type Counts = { ipHour: number; ipDay: number; emailDay: number; globalHour: number };

export const MESSAGES = {
  expired: "This form has expired. Your details are still here: please check them and send again.",
  tooFast: "That was sent very quickly. Please wait a moment and send again.",
  tooBig: "That request is too large. Please shorten your message and try again.",
  ip: "Too many enquiries have been sent from your network. Please try again in an hour.",
  email: "We already have enquiries from this email address today. We will reply as soon as we can.",
  busy: "We are receiving a lot of enquiries right now. Please try again a little later.",
  unavailable: "We could not receive your enquiry right now. Please try again later.",
  failed: "Your enquiry could not be sent. Nothing was saved; please try again.",
} as const;

// ---- Validation (zod, at the boundary) -----------------------------------------------------------------------------------------

/** Control characters out, line breaks normalised. Newlines and tabs survive in the message only. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g;
const oneLine = (s: string) => s.replace(CONTROL, "").replace(/\s+/g, " ").trim();
const multiLine = (s: string) => s.replace(/\r\n?/g, "\n").replace(CONTROL, "").replace(/\n{3,}/g, "\n\n").trim();

const line = (label: string, max: number) => z.string().transform(oneLine).pipe(z.string().max(max, `${label} is too long (max ${max})`));

const enquirySchema = z.object({
  name: line("Name", FIELD_MAX.name).pipe(z.string().min(1, "Enter your name")),
  organisation: line("Organisation", FIELD_MAX.organisation),
  email: line("Email", FIELD_MAX.email).pipe(z.string().min(1, "Enter your email address, so we can reply")).refine(validEmail, "The email address is not valid"),
  phone: line("Phone", FIELD_MAX.phone).refine((v) => v === "" || validPhone(v), "The phone number is not valid"),
  message: z.string().transform(multiLine).pipe(
    z.string().min(MESSAGE_MIN, `Tell us a little about what you need (at least ${MESSAGE_MIN} characters)`).max(FIELD_MAX.message, `The message is too long (max ${FIELD_MAX.message})`),
  ),
});

export type EnquiryValidation = { ok: true; data: Enquiry } | { ok: false; error: string; field: keyof Enquiry };

/** Untrusted fields in, cleaned fields (email lower-cased) or the first problem out. Nothing is trusted from the client. */
export function validateEnquiry(raw: Record<string, unknown>): EnquiryValidation {
  const pick = (k: keyof Enquiry) => (typeof raw[k] === "string" ? (raw[k] as string) : "");
  const r = enquirySchema.safeParse({ name: pick("name"), organisation: pick("organisation"), email: pick("email"), phone: pick("phone"), message: pick("message") });
  if (!r.success) {
    const i = r.error.issues[0];
    return { ok: false, error: i.message, field: (i.path[0] as keyof Enquiry) ?? "message" };
  }
  return { ok: true, data: { ...r.data, email: r.data.email.toLowerCase() } };
}

/** The lead needs an organisation name; a private person is filed under their own name. */
export const organisationFor = (e: Pick<Enquiry, "name" | "organisation">): string => e.organisation || e.name;

// ---- Form token: proves the form was served by us, when, and makes a double submit harmless ------------------------------------------

const derive = (secret: string, purpose: string) => createHmac("sha256", secret).update(purpose).digest();
const sign = (secret: string, body: string) => createHmac("sha256", derive(secret, "eakos-enquiry-form-v1")).update(body).digest("hex");

export function issueFormToken(secret: string, now: Date, nonce: string = randomBytes(9).toString("hex")): string {
  const body = `${now.getTime()}.${nonce}`;
  return `${body}.${sign(secret, body)}`;
}

export type TokenCheck = { ok: true; nonce: string; ageMs: number } | { ok: false; reason: "malformed" | "forged" | "expired" | "too_fast" };

export function checkFormToken(secret: string, token: string, now: Date): TokenCheck {
  const m = /^(\d{10,16})\.([0-9a-f]{18})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return { ok: false, reason: "malformed" };
  const [, at, nonce, sig] = m;
  const good = Buffer.from(sign(secret, `${at}.${nonce}`), "hex");
  const given = Buffer.from(sig, "hex");
  if (good.length !== given.length || !timingSafeEqual(good, given)) return { ok: false, reason: "forged" };
  const ageMs = now.getTime() - Number(at);
  if (ageMs < 0) return { ok: false, reason: "forged" };
  if (ageMs > TOKEN_MAX_AGE_MS) return { ok: false, reason: "expired" };
  if (ageMs < MIN_FILL_MS) return { ok: false, reason: "too_fast" };
  return { ok: true, nonce, ageMs };
}

/** Idempotency key stored in `Lead.clientToken` (unique): the same form can create one lead, however often it is posted. */
export const clientTokenFor = (nonce: string) => `web-${nonce}`;

// ---- Who is asking: network address and email, as keyed hashes ------------------------------------------------------------------------

/** Keyed hash for the attempt table. The key comes from the server secret, so the stored value cannot be reversed by trying addresses. */
export function hashFor(secret: string, kind: "ip" | "email", value: string): string {
  return createHmac("sha256", derive(secret, "eakos-enquiry-hash-v1")).update(`${kind}:${value}`).digest("hex").slice(0, 32);
}

function expandV6(ip: string): string[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s = `${s.slice(0, s.length - v4[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  let groups: string[];
  if (halves.length === 1) groups = head;
  else {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    groups = [...head, ...Array<string>(fill).fill("0"), ...tail];
  }
  return groups.length === 8 ? groups.map((g) => g.padStart(4, "0")) : null;
}

/**
 * The bucket one visitor is counted in. Behind Caddy the LAST X-Forwarded-For entry is the address Caddy itself saw, so it cannot be
 * forged by the client (an earlier entry can). IPv6 is counted per /64 so one home network cannot rotate through 2^64 addresses.
 * Anything unreadable shares one "unknown" bucket, which is the strictest outcome.
 */
export function clientBucket(forwardedFor: string | null | undefined, realIp?: string | null): string {
  const parts = (forwardedFor ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const raw = parts.length ? parts[parts.length - 1] : (realIp ?? "").trim();
  const kind = isIP(raw);
  if (kind === 4) return raw;
  if (kind === 6) {
    const g = expandV6(raw);
    if (!g) return "unknown";
    if (g.slice(0, 5).every((x) => x === "0000") && g[5] === "ffff") return `${parseInt(g[6].slice(0, 2), 16)}.${parseInt(g[6].slice(2), 16)}.${parseInt(g[7].slice(0, 2), 16)}.${parseInt(g[7].slice(2), 16)}`;
    return `${g.slice(0, 4).join(":")}/64`;
  }
  return "unknown";
}

// ---- Throttle -----------------------------------------------------------------------------------------------------------------------

export type ThrottleReason = "ip" | "email" | "busy";

/** Blocks when the attempts already on record reach the limit. Pure so the numbers are tested. */
export function throttleReason(c: Counts, limits: Limits = LIMITS): ThrottleReason | null {
  if (c.ipHour >= limits.ipPerHour || c.ipDay >= limits.ipPerDay) return "ip";
  if (c.emailDay >= limits.emailPerDay) return "email";
  if (c.globalHour >= limits.globalPerHour) return "busy";
  return null;
}

// ---- Owner: lib/enquiry-assign.ts (slice 5.2) ------------------------------------------------------------------------------------
export { chooseEnquiryOwner } from "./enquiry-assign";

export const LEAD_CREATED_TEXT = "Lead created from the website enquiry form";
export const ENQUIRY_NOTICE_TITLE = "New website enquiry";

// ---- The whole decision, over a store ---------------------------------------------------------------------------------------------

export type AttemptOutcome = "accepted" | "honeypot" | "invalid" | "failed";
export type AcceptInput = { assignment: Assignment; enquiry: Enquiry; clientToken: string; ipHash: string; emailHash: string };
export interface EnquiryStore {
  /** Serialise concurrent submissions from one address (a transaction-scoped advisory lock in production). Called before the first count. */
  lock(ipHash: string): Promise<void>;
  counts(keys: { ipHash: string; emailHash: string | null }, now: Date): Promise<Counts>;
  record(outcome: AttemptOutcome, keys: { ipHash: string; emailHash: string | null }, now: Date): Promise<void>;
  /** Members, heads, paused people, the fixed owner for this source and the rotation pointer. Takes a lock held to the end of the transaction, so two enquiries never read the same pointer. */
  assignmentInput(source: string): Promise<AssignInput>;
  /** Writes the lead, its history, the owner's notice, the audit event and the "accepted" attempt together. "duplicate" = this form already created one. */
  accept(a: AcceptInput, now: Date): Promise<"created" | "duplicate">;
}

export type EnquiryResult =
  | { kind: "accepted" }
  | { kind: "silent" }
  | { kind: "error"; message: string; field?: keyof Enquiry; freshToken?: boolean }
  | { kind: "unavailable" };

export type ProcessInput = { fields: Record<string, unknown>; token: string; honeypot: string; ipBucket: string; now: Date; secret: string; limits?: Limits };

export async function processEnquiry(store: EnquiryStore, i: ProcessInput): Promise<EnquiryResult> {
  const limits = i.limits ?? LIMITS;
  // 1. Cheap checks that need no database. A forged or instant post costs us one HMAC.
  const tok = checkFormToken(i.secret, i.token, i.now);
  if (!tok.ok) return tok.reason === "too_fast" ? { kind: "error", message: MESSAGES.tooFast } : { kind: "error", message: MESSAGES.expired, freshToken: true };

  const ipHash = hashFor(i.secret, "ip", i.ipBucket);
  await store.lock(ipHash);

  // 2. Address throttle. A blocked request writes nothing, so a block does not extend itself and the table cannot be flooded.
  const first = await store.counts({ ipHash, emailHash: null }, i.now);
  if (throttleReason(first, limits) === "ip") return { kind: "error", message: MESSAGES.ip };

  // 3. Honeypot: look like success, create nothing, count the attempt.
  if (i.honeypot.trim() !== "") {
    await store.record("honeypot", { ipHash, emailHash: null }, i.now);
    return { kind: "silent" };
  }

  // 4. Validation. A person's typo is an attempt too (the hourly limit leaves room for several).
  const v = validateEnquiry(i.fields);
  if (!v.ok) {
    await store.record("invalid", { ipHash, emailHash: null }, i.now);
    return { kind: "error", message: v.error, field: v.field };
  }
  const emailHash = hashFor(i.secret, "email", v.data.email);

  // 5. Per-email and overall limits, now that the email is known.
  const second = await store.counts({ ipHash, emailHash }, i.now);
  const why = throttleReason(second, limits);
  if (why === "email") return { kind: "error", message: MESSAGES.email, field: "email" };
  if (why === "busy") return { kind: "error", message: MESSAGES.busy };
  if (why === "ip") return { kind: "error", message: MESSAGES.ip };

  // 6. Somebody has to own it.
  const assignment = chooseOwner(await store.assignmentInput(ENQUIRY_SOURCE));
  if (!assignment) {
    await store.record("failed", { ipHash, emailHash }, i.now);
    return { kind: "unavailable" };
  }

  await store.accept({ assignment, enquiry: v.data, clientToken: clientTokenFor(tok.nonce), ipHash, emailHash }, i.now);
  return { kind: "accepted" };
}
