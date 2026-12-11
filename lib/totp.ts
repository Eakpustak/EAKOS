import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Two-step sign-in with an authenticator app (RFC 6238 TOTP: SHA-1, 6 digits, 30-second steps), and single-use recovery codes.
 * Pure apart from randomness: no DB, no session. Optional for everyone (user decision 2026-12-11).
 *
 * - The secret is 20 random bytes, shown once as base32 and as an otpauth:// link; stored sealed (lib/secret-box.ts), never in clear.
 * - A code is accepted for the current step and one step either side (clock drift), and never twice: the caller stores the last
 *   accepted step and passes it back, so a code seen over someone's shoulder cannot be replayed within its window.
 * - Recovery codes are 10 random codes of 10 characters, shown once; only their SHA-256 hashes are kept, and each works once.
 */

export const TOTP_DIGITS = 6;
export const TOTP_STEP_SECONDS = 30;
export const TOTP_WINDOW = 1;
export const RECOVERY_CODE_COUNT = 10;
export const ISSUER = "EAK PUSTAK Workspace";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer | null {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  if (!/^[A-Z2-7]+$/.test(clean)) return null;
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** HOTP (RFC 4226) for one counter value. */
export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export const stepAt = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);

export function totpAt(secretB32: string, nowMs: number): string {
  const key = base32Decode(secretB32);
  if (!key) throw new Error("bad secret");
  return hotp(key, stepAt(nowMs));
}

const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Check a typed code. Returns the step it matched (store it as the last used step), or null. A step at or before `lastStep` is
 * refused even when the digits match, so the same code cannot be used twice.
 */
export function verifyTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null): number | null {
  const typed = code.replace(/\s/g, "");
  if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(typed)) return null;
  const key = base32Decode(secretB32);
  if (!key) return null;
  const now = stepAt(nowMs);
  for (let d = -TOTP_WINDOW; d <= TOTP_WINDOW; d++) {
    const step = now + d;
    if (lastStep !== null && step <= lastStep) continue;
    if (sameText(hotp(key, step), typed)) return step;
  }
  return null;
}

/** otpauth:// link an authenticator app understands (also what a QR code would hold). The account label is the email. */
export function otpauthUri(secretB32: string, account: string): string {
  const label = encodeURIComponent(`${ISSUER}:${account}`);
  const q = new URLSearchParams({ secret: secretB32, issuer: ISSUER, algorithm: "SHA1", digits: String(TOTP_DIGITS), period: String(TOTP_STEP_SECONDS) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

/** "ABCD EFGH ..." for reading aloud or typing. */
export function groupSecret(secretB32: string): string {
  return secretB32.replace(/(.{4})/g, "$1 ").trim();
}

// ---- Recovery codes ------------------------------------------------------------------------------------------------

const RC_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i

export function normaliseRecoveryCode(s: string): string {
  return s.toLowerCase().replace(/[\s-]/g, "");
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normaliseRecoveryCode(code)).digest("hex");
}

/** Fresh codes, formatted "abcde-fghjk", and the hashes to store. */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const bytes = randomBytes(10);
    let s = "";
    for (const b of bytes) s += RC_ALPHABET[b % RC_ALPHABET.length];
    codes.push(`${s.slice(0, 5)}-${s.slice(5)}`);
  }
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

/** Does `typed` match one of the stored hashes? Returns the remaining hashes (that one removed), or null. */
export function redeemRecoveryCode(stored: string[], typed: string): string[] | null {
  const n = normaliseRecoveryCode(typed);
  if (!/^[a-z0-9]{10}$/.test(n)) return null;
  const h = hashRecoveryCode(n);
  const i = stored.findIndex((s) => sameText(s, h));
  return i === -1 ? null : [...stored.slice(0, i), ...stored.slice(i + 1)];
}

/** What the second box on the sign-in page accepted. */
export function looksLikeRecoveryCode(s: string): boolean {
  return /^[a-z0-9]{10}$/.test(normaliseRecoveryCode(s)) && !/^\d+$/.test(normaliseRecoveryCode(s));
}
