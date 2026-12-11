import { db } from "./db";
import { FAIL_WINDOW_MS, LOCK_MS, guardHash, ipBlocked, lockMessage, lockedUntil } from "./login-guard";

/** Salt for the stored hashes: the app secret, so the table alone cannot be reversed. */
function salt(): string {
  return (process.env.NEXTAUTH_SECRET ?? "").trim() || "eakos";
}
export const emailKey = (email: string) => guardHash("email", email, salt());
export const ipKey = (ip: string) => guardHash("ip", ip, salt());

/** Refusal message when this account or this network address is locked out, else null. */
export async function loginRefusal(email: string, ip: string, now = new Date()): Promise<string | null> {
  const since = new Date(now.getTime() - FAIL_WINDOW_MS - LOCK_MS);
  const [mine, fromIp] = await Promise.all([
    db.loginAttempt.findMany({ where: { kind: "login", emailHash: emailKey(email), success: false, at: { gte: since } }, select: { at: true }, orderBy: { at: "asc" }, take: 200 }),
    db.loginAttempt.count({ where: { kind: "login", ipHash: ipKey(ip), success: false, at: { gte: new Date(now.getTime() - FAIL_WINDOW_MS) } } }),
  ]);
  const until = lockedUntil(mine, now.getTime());
  if (until) return lockMessage(until, now.getTime());
  if (ipBlocked(fromIp)) return lockMessage(now.getTime() + FAIL_WINDOW_MS, now.getTime());
  return null;
}

/** Never throws: a failure to record must not stop or allow a sign-in by itself. */
export async function recordAttempt(kind: "login" | "reset", email: string, ip: string, success: boolean): Promise<void> {
  try {
    await db.loginAttempt.create({ data: { kind, emailHash: emailKey(email), ipHash: ipKey(ip), success } });
  } catch (e) {
    console.error("[login-guard] could not record attempt", e instanceof Error ? e.message : e);
  }
}

/** How many reset emails were asked for this account / from this address in the last hour. */
export async function resetRequestsLastHour(email: string, ip: string, now = new Date()) {
  const since = new Date(now.getTime() - 3_600_000);
  const [account, address] = await Promise.all([
    db.loginAttempt.count({ where: { kind: "reset", emailHash: emailKey(email), at: { gte: since } } }),
    db.loginAttempt.count({ where: { kind: "reset", ipHash: ipKey(ip), at: { gte: since } } }),
  ]);
  return { account, address };
}

/** Old attempts are only clutter after a day (the windows are 15-60 minutes). Called by the existing background worker. */
export async function pruneLoginAttempts(now = new Date()): Promise<number> {
  const r = await db.loginAttempt.deleteMany({ where: { at: { lt: new Date(now.getTime() - 86_400_000) } } });
  return r.count;
}
