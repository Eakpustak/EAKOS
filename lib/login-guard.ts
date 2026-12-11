import { createHash, randomBytes } from "node:crypto";

/**
 * Sign-in protection (feature: login security). Pure: no DB, no session.
 *
 * - Lockout per ACCOUNT: after 5 failed sign-ins for one email address in 15 minutes, that address is refused for 15 minutes from the
 *   last failure, even with the right password. A correct sign-in does not reset the count early (so an attacker cannot interleave).
 * - Throttle per ADDRESS (IP): 30 failures in 15 minutes from one network address, whatever the emails, refuse that address.
 * - Only hashes are stored (email and IP are personal data); the reply never says whether the email exists.
 * - Forgot password: at most 3 reset emails per account per hour and 10 per address per hour; a link works once, for 30 minutes.
 */

export const ACCOUNT_FAIL_LIMIT = 5;
export const IP_FAIL_LIMIT = 30;
export const FAIL_WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;
export const RESET_PER_ACCOUNT_HOUR = 3;
export const RESET_PER_IP_HOUR = 10;
export const RESET_TTL_MS = 30 * 60_000;

/** Salted with the app secret so the table alone cannot be reversed by hashing a list of emails. */
export function guardHash(kind: "email" | "ip", value: string, salt: string): string {
  return createHash("sha256").update(`${kind}:${salt}:${value.trim().toLowerCase()}`).digest("hex");
}

export type Failure = { at: Date };

/** Locked until when (ms), or null. `failures` = this account's failed attempts in the last FAIL_WINDOW_MS + LOCK_MS. */
export function lockedUntil(failures: Failure[], nowMs: number): number | null {
  const recent = failures.map((f) => f.at.getTime()).filter((t) => t > nowMs - FAIL_WINDOW_MS - LOCK_MS).sort((a, b) => a - b);
  // Find any 15-minute window holding the limit whose last failure is less than LOCK_MS ago.
  for (let i = ACCOUNT_FAIL_LIMIT - 1; i < recent.length; i++) {
    const last = recent[i], first = recent[i - (ACCOUNT_FAIL_LIMIT - 1)];
    if (last - first <= FAIL_WINDOW_MS) {
      const newest = recent[recent.length - 1];
      const until = newest + LOCK_MS;
      if (until > nowMs) return until;
    }
  }
  return null;
}

export function ipBlocked(ipFailuresInWindow: number): boolean {
  return ipFailuresInWindow >= IP_FAIL_LIMIT;
}

export function lockMessage(untilMs: number, nowMs: number): string {
  const mins = Math.max(1, Math.ceil((untilMs - nowMs) / 60_000));
  return `Too many failed sign-ins. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or use "Forgot password".`;
}

/**
 * The first address in X-Forwarded-For as set by our own reverse proxy (Caddy), else the direct peer. Only used for throttling, so a
 * forged header costs an attacker nothing they did not already have; the per-account lock does not depend on it.
 */
export function clientIp(headers: Record<string, string | string[] | undefined> | undefined): string {
  const h = headers ?? {};
  const pick = (k: string) => { const v = h[k] ?? h[k.toLowerCase()]; return Array.isArray(v) ? v[0] : v; };
  const xff = pick("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 64);
  return (pick("x-real-ip") ?? "unknown").trim().slice(0, 64);
}

// Sign-in result codes live in lib/login-error.ts (no node:crypto, so the client sign-in page can import them).
export { LOGIN_ERROR, loginErrorMessage } from "./login-error";

// ---- Password reset links ---------------------------------------------------------------------------------------------

/** A random link token (sent by email, never stored) and its SHA-256 hash (stored). */
export function newResetToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashResetToken(token) };
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(`reset:${token}`).digest("hex");
}

/** A token as it may appear in the link: 43 base64url characters. Anything else is refused before touching the database. */
export function isResetTokenShape(s: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(s);
}

export type ResetRow = { expiresAt: Date; usedAt: Date | null; userActive: boolean };
export function resetTokenUsable(r: ResetRow | null, nowMs: number): boolean {
  return !!r && r.usedAt === null && r.expiresAt.getTime() > nowMs && r.userActive;
}

/** Same reply whether or not the address has an account, so the form cannot be used to find out who works here. */
export const RESET_SENT_MESSAGE = "If that address belongs to an active account, a link to choose a new password is on its way. It works once, for 30 minutes. Check your spam folder too.";
