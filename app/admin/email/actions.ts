"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { appBaseUrl, loadSmtpConfig, sendMail } from "@/lib/mail";
import { absoluteUrl, renderTestEmail } from "@/lib/mail-template";

function back(kind: "error" | "ok", msg: string): never {
  redirect(`/admin/email?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

const TEST_LIMIT = 5;
const TEST_WINDOW_MS = 10 * 60 * 1000;

/** Send a test message to the signed-in administrator's own address, so a wrong SMTP setting shows up here and not in production. */
export async function sendTestEmail() {
  const admin = await requireAdmin();
  const cfg = loadSmtpConfig();
  if (!cfg) back("error", "SMTP is not configured. Set SMTP_HOST and SMTP_FROM in .env, then restart the app.");

  const recent = await db.auditEvent.count({
    where: { actorUserId: admin.id, action: "email.test", createdAt: { gte: new Date(Date.now() - TEST_WINDOW_MS) } },
  });
  if (recent >= TEST_LIMIT) back("error", "Too many test emails. Wait a few minutes and try again.");

  const mail = renderTestEmail({ name: admin.displayName, settingsUrl: absoluteUrl(appBaseUrl(), "/settings") });
  let failure: string | null = null;
  try {
    await sendMail(cfg, { to: admin.email, subject: mail.subject, text: mail.text, html: mail.html });
  } catch (e) {
    failure = (e instanceof Error ? e.message : String(e)).slice(0, 300);
  }
  await db.auditEvent.create({
    data: { actorUserId: admin.id, action: "email.test", resourceType: "email", outcome: failure ? "failed" : "success", metadata: failure ? { error: failure } : undefined },
  });
  if (failure) back("error", `The test email failed: ${failure}`);
  back("ok", `Test email sent to ${admin.email}. Check that inbox (and spam) to confirm delivery.`);
}

/** Put emails that gave up (FAILED, last 24 hours) back in the queue after the cause has been fixed. */
export async function retryFailedEmails() {
  const admin = await requireAdmin();
  const res = await db.notification.updateMany({
    where: { emailStatus: "FAILED", createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    data: { emailStatus: "PENDING", emailAttempts: 0, emailAttemptedAt: null, emailError: null },
  });
  await db.auditEvent.create({
    data: { actorUserId: admin.id, action: "email.retry_failed", resourceType: "email", outcome: "success", metadata: { count: res.count } },
  });
  revalidatePath("/admin/email");
  back("ok", res.count === 0 ? "No failed emails from the last 24 hours to retry." : `${res.count} email${res.count === 1 ? "" : "s"} queued to send again.`);
}
