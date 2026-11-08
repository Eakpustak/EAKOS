/**
 * Delivery policy for notification emails. Pure, so the retry rules can be tested without a database or SMTP server.
 *
 * A notification email is a courtesy copy of an in-app notification. It is never an acknowledgement
 * (docs/PRD: a message that was sent is not a message that was seen), so we try a bounded number of
 * times and then stop; the in-app notification always remains.
 */
export const MAX_EMAIL_ATTEMPTS = 5;
/** Never email something that is more than a day old: stale "assigned to you" mail is noise. */
export const MAX_EMAIL_AGE_MS = 24 * 60 * 60 * 1000;
/** A row stuck in SENDING (process died mid-send) is released after this long. */
export const STALE_SENDING_MS = 5 * 60 * 1000;
export const FLUSH_BATCH = 200;

/** 1 min, 2, 4, 8 ... capped at 1 hour. `attempts` is how many tries have already been made. */
export function retryDelayMs(attempts: number): number {
  const n = Math.max(1, Math.floor(attempts));
  return Math.min(60 * 60 * 1000, 60_000 * 2 ** (n - 1));
}

export function isDue(row: { emailAttempts: number; emailAttemptedAt: Date | null }, now: Date): boolean {
  if (!row.emailAttemptedAt || row.emailAttempts <= 0) return true;
  return now.getTime() - row.emailAttemptedAt.getTime() >= retryDelayMs(row.emailAttempts);
}

export function isTooOld(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() > MAX_EMAIL_AGE_MS;
}

export function isStaleSending(attemptedAt: Date | null, now: Date): boolean {
  return !attemptedAt || now.getTime() - attemptedAt.getTime() > STALE_SENDING_MS;
}

/** Status after a failed attempt. `attemptsMade` already includes the attempt that just failed. */
export function statusAfterFailure(attemptsMade: number, permanent: boolean): "PENDING" | "FAILED" {
  return permanent || attemptsMade >= MAX_EMAIL_ATTEMPTS ? "FAILED" : "PENDING";
}

export type SkipReason = "read" | "inactive" | "opted_out" | "no_address";

/** Why a pending notification should not be emailed at all, or null to go ahead. */
export function skipReason(
  n: { readAt: Date | null },
  u: { status: string; emailNotifications: boolean; email: string | null },
): SkipReason | null {
  if (n.readAt) return "read";
  if (u.status !== "ACTIVE") return "inactive";
  if (!u.emailNotifications) return "opted_out";
  if (!u.email) return "no_address";
  return null;
}

export const SKIP_TEXT: Record<SkipReason, string> = {
  read: "Already read in the app",
  inactive: "Account not active",
  opted_out: "Person turned email notifications off",
  no_address: "No email address",
};
