"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { validatePassword } from "@/lib/account";
import { appBaseUrl, isEmailAddress, loadSmtpConfig, sendMail } from "@/lib/mail";
import { absoluteUrl, renderPasswordResetEmail } from "@/lib/mail-template";
import { RESET_PER_ACCOUNT_HOUR, RESET_PER_IP_HOUR, RESET_TTL_MS, clientIp, hashResetToken, isResetTokenShape, newResetToken, resetTokenUsable } from "@/lib/login-guard";
import { recordAttempt, resetRequestsLastHour } from "@/lib/login-guard-server";
import { isSystemAccount } from "@/lib/enquiry";

/**
 * Public "forgot password" (no session). The reply is the same whether or not the address has an account; throttled per account and
 * per network address; the token is random, stored only as a hash, works once for 30 minutes, and using it ends every sign-in.
 * Nothing typed goes into an address.
 */
async function ipNow(): Promise<string> {
  const h = await headers();
  return clientIp({ "x-forwarded-for": h.get("x-forwarded-for") ?? undefined, "x-real-ip": h.get("x-real-ip") ?? undefined });
}

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const ip = await ipNow();
  if (!isEmailAddress(email)) redirect("/password-reset?e=email");
  const cfg = loadSmtpConfig();
  const base = appBaseUrl();
  if (!cfg || !base) redirect("/password-reset?e=nomail");

  const recent = await resetRequestsLastHour(email, ip);
  await recordAttempt("reset", email, ip, true);
  if (recent.account >= RESET_PER_ACCOUNT_HOUR || recent.address >= RESET_PER_IP_HOUR) redirect("/password-reset?sent=1");

  const user = await db.user.findUnique({ where: { email }, select: { id: true, displayName: true, status: true, email: true } });
  if (user && user.status === "ACTIVE" && !isSystemAccount(user.email)) {
    const { token, hash } = newResetToken();
    await db.$transaction([
      // Only the newest link works.
      db.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
      db.passwordResetToken.create({ data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) } }),
      db.auditEvent.create({ data: { actorUserId: user.id, action: "account.password_reset_requested", resourceType: "user", resourceId: user.id, outcome: "success" } }),
    ]);
    const mail = renderPasswordResetEmail({ name: user.displayName, url: absoluteUrl(base, `/password-reset/${token}`)!, minutes: RESET_TTL_MS / 60_000 });
    try {
      await sendMail(cfg!, { to: user.email, subject: mail.subject, text: mail.text, html: mail.html });
    } catch (e) {
      console.error("[password-reset] email failed:", e instanceof Error ? e.message : e);
    }
  }
  redirect("/password-reset?sent=1");
}

export async function completePasswordReset(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const next = String(formData.get("newPassword") ?? "");
  const confirm = String(formData.get("confirmPassword") ?? "");
  if (!isResetTokenShape(token)) redirect("/password-reset?e=link");
  const path = `/password-reset/${token}`;
  const row = await db.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(token) }, include: { user: { select: { id: true, email: true, displayName: true, status: true } } } });
  if (!row || !resetTokenUsable({ expiresAt: row.expiresAt, usedAt: row.usedAt, userActive: row.user.status === "ACTIVE" }, Date.now())) redirect("/password-reset?e=link");
  if (next !== confirm) redirect(`${path}?e=match`);
  const weak = validatePassword(next, { email: row.user.email, displayName: row.user.displayName });
  if (weak) redirect(`${path}?e=weak`);

  const passwordHash = await bcrypt.hash(next, 12);
  const done = await db.$transaction(async (tx) => {
    // Claim the token first: a second submit (or a stolen copy) finds it used and changes nothing.
    const claim = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (claim.count !== 1) return false;
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash, passwordChangedAt: new Date(), mustChangePassword: false } });
    await tx.notification.create({ data: { userId: row.userId, type: "account.password_reset", title: "Your password was reset with an email link" } });
    await tx.auditEvent.create({ data: { actorUserId: row.userId, action: "account.password_reset", resourceType: "user", resourceId: row.userId, outcome: "success" } });
    return true;
  });
  if (!done) redirect("/password-reset?e=link");
  redirect("/login?notice=password-reset");
}
