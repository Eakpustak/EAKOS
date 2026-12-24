"use server";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { open, seal, secretKey } from "@/lib/secret-box";
import { newRecoveryCodes, newTotpSecret, redeemRecoveryCode, verifyTotp } from "@/lib/totp";
import { parsePending, twoStepRequired, type Pending } from "@/lib/two-step";

/**
 * Two-step sign-in in Account settings (optional, unless lib/two-step.ts requires it for the role). Setup: a secret is made and kept sealed as "pending" until the person
 * proves their app works by typing a code; then recovery codes are made, shown once (sealed as pending until they press Done), and only
 * their hashes are kept. Turning it off needs the password and a code. Wrong codes here are throttled like wrong current passwords.
 */
const PATH = "/settings";
function back(kind: "error" | "ok", msg: string): never {
  redirect(`${PATH}?${new URLSearchParams({ [kind]: msg }).toString()}#two-step`);
}
const ATTEMPTS = 5;
const WINDOW_MS = 15 * 60_000;

async function throttled(userId: string) {
  const n = await db.auditEvent.count({ where: { actorUserId: userId, action: "account.two_step", outcome: "denied", createdAt: { gte: new Date(Date.now() - WINDOW_MS) } } });
  return n >= ATTEMPTS;
}
async function denied(userId: string, step: string) {
  await db.auditEvent.create({ data: { actorUserId: userId, action: "account.two_step", resourceType: "user", resourceId: userId, outcome: "denied", metadata: { step } } });
}
function key() {
  try { return secretKey(); } catch { back("error", "Two-step sign-in needs NEXTAUTH_SECRET (or GOOGLE_TOKEN_KEY) set on the server. Ask an administrator."); }
}
const sealPending = (p: Pending) => seal(JSON.stringify(p), key()!);

export async function startTwoStep() {
  const user = await requireUser({ allowTwoStepSetup: true });
  if (user.totpEnabledAt) back("ok", "Two-step sign-in is already on.");
  await db.user.update({ where: { id: user.id }, data: { totpPendingEnc: sealPending({ secret: newTotpSecret() }) } });
  redirect(`${PATH}#two-step`);
}

export async function cancelTwoStepSetup() {
  const user = await requireUser({ allowTwoStepSetup: true });
  await db.user.update({ where: { id: user.id }, data: { totpPendingEnc: null } });
  back("ok", "Setup cancelled. Nothing was changed.");
}

export async function confirmTwoStep(formData: FormData) {
  const user = await requireUser({ allowTwoStepSetup: true });
  if (await throttled(user.id)) back("error", "Too many wrong codes. Wait 15 minutes and try again.");
  const pending = user.totpPendingEnc ? parsePending(open(user.totpPendingEnc, key()!)) : null;
  if (!pending?.secret) back("error", "Start the setup again.");
  const step = verifyTotp(pending!.secret!, String(formData.get("code") ?? ""), Date.now(), null);
  if (step === null) {
    await denied(user.id, "confirm");
    back("error", "That code is not right. Check the time on your phone is set automatically, then type the newest code.");
  }
  const { codes, hashes } = newRecoveryCodes();
  const res = await db.$transaction(async (tx) => {
    const r = await tx.user.updateMany({
      where: { id: user.id, totpEnabledAt: null, totpPendingEnc: user.totpPendingEnc },
      data: { totpSecretEnc: seal(pending!.secret!, key()!), totpEnabledAt: new Date(), totpLastStep: step, totpRecoveryHashes: hashes, totpPendingEnc: sealPending({ codes }) },
    });
    if (r.count === 1) {
      await tx.notification.create({ data: { userId: user.id, type: "account.two_step_on", title: "Two-step sign-in was turned on for your account" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "account.two_step.enable", resourceType: "user", resourceId: user.id, outcome: "success" } });
    }
    return r.count;
  });
  if (res !== 1) back("error", "This changed in another window. Reload the page.");
  back("ok", "Two-step sign-in is on. Save your recovery codes now: they are shown only once.");
}

/** Hide the recovery codes that were just shown. */
export async function dismissRecoveryCodes() {
  const user = await requireUser();
  await db.user.update({ where: { id: user.id }, data: { totpPendingEnc: null } });
  back("ok", "Done. Keep your recovery codes somewhere safe, away from your phone.");
}

/** Check a code typed in settings: authenticator first, then a recovery code (which is used up). */
async function checkCode(user: { id: string; totpSecretEnc: string | null; totpLastStep: number | null; totpRecoveryHashes: string[] }, code: string): Promise<boolean> {
  const secret = user.totpSecretEnc ? open(user.totpSecretEnc, key()!) : null;
  const step = secret ? verifyTotp(secret, code, Date.now(), user.totpLastStep) : null;
  if (step !== null) {
    const r = await db.user.updateMany({ where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
    return r.count === 1;
  }
  const left = redeemRecoveryCode(user.totpRecoveryHashes, code);
  if (!left) return false;
  const r = await db.user.updateMany({ where: { id: user.id, totpRecoveryHashes: { equals: user.totpRecoveryHashes } }, data: { totpRecoveryHashes: left } });
  return r.count === 1;
}

export async function regenerateRecoveryCodes(formData: FormData) {
  const user = await requireUser();
  if (!user.totpEnabledAt) back("error", "Two-step sign-in is off.");
  if (await throttled(user.id)) back("error", "Too many wrong codes. Wait 15 minutes and try again.");
  if (!(await checkCode(user, String(formData.get("code") ?? "")))) {
    await denied(user.id, "regenerate");
    back("error", "That code is not right, or it was already used.");
  }
  const { codes, hashes } = newRecoveryCodes();
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { totpRecoveryHashes: hashes, totpPendingEnc: sealPending({ codes }) } }),
    db.auditEvent.create({ data: { actorUserId: user.id, action: "account.two_step.recovery_codes", resourceType: "user", resourceId: user.id, outcome: "success" } }),
  ]);
  back("ok", "New recovery codes made. The old ones no longer work. Save these now.");
}

export async function disableTwoStep(formData: FormData) {
  const user = await requireUser();
  if (!user.totpEnabledAt) back("ok", "Two-step sign-in is already off.");
  if (twoStepRequired(user)) back("error", "Two-step sign-in is required for your role, so it cannot be turned off.");
  if (await throttled(user.id)) back("error", "Too many wrong attempts. Wait 15 minutes and try again.");
  const passwordOk = user.passwordHash ? await bcrypt.compare(String(formData.get("password") ?? ""), user.passwordHash) : false;
  if (!passwordOk || !(await checkCode(user, String(formData.get("code") ?? "")))) {
    await denied(user.id, "disable");
    back("error", "The password or the code is not right.");
  }
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, totpRecoveryHashes: [], totpPendingEnc: null } }),
    db.notification.create({ data: { userId: user.id, type: "account.two_step_off", title: "Two-step sign-in was turned off for your account" } }),
    db.auditEvent.create({ data: { actorUserId: user.id, action: "account.two_step.disable", resourceType: "user", resourceId: user.id, outcome: "success" } }),
  ]);
  back("ok", "Two-step sign-in is off. Your password alone signs you in again.");
}
