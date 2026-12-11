import { db } from "./db";
import { appBaseUrl, isPermanentFailure, loadSmtpConfig, sendMail, smtpCodeOf, type SmtpConfig } from "./mail";
import {
  FLUSH_BATCH, SKIP_TEXT, STALE_SENDING_MS, isDue, isStaleSending, isTooOld, skipReason, statusAfterFailure,
} from "./mail-policy";
import { absoluteUrl, renderNotificationEmail, type EmailItem } from "./mail-template";
import { notificationKind, notificationPath } from "./notification-link";

/**
 * Sends email copies of in-app notifications.
 *
 * The Notification table is the outbox: every row starts as emailStatus = PENDING (the column default),
 * so none of the places that create notifications had to change. One pass of this function:
 *   1. releases rows stuck in SENDING, and drops rows too old to be useful,
 *   2. skips rows that should not be mailed (already read, person opted out, inactive),
 *   3. groups what is left per person (one email, however many notifications arrived together),
 *   4. claims the rows, sends, and records SENT, a retry, or FAILED.
 */
export type FlushResult = { configured: boolean; sent: number; failed: number; retrying: number; skipped: number };

export async function flushNotificationEmails(now: Date = new Date(), cfgOverride?: SmtpConfig | null): Promise<FlushResult> {
  const cfg = cfgOverride === undefined ? loadSmtpConfig() : cfgOverride;
  const result: FlushResult = { configured: !!cfg, sent: 0, failed: 0, retrying: 0, skipped: 0 };
  if (!cfg) return result;

  await db.notification.updateMany({
    where: { emailStatus: "SENDING", emailAttemptedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } },
    data: { emailStatus: "PENDING" },
  });
  // A send attempt that never recorded a time (crash between claim and write) is also released.
  await db.notification.updateMany({ where: { emailStatus: "SENDING", emailAttemptedAt: null }, data: { emailStatus: "PENDING" } });

  const rows = await db.notification.findMany({
    where: { emailStatus: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: FLUSH_BATCH,
    select: {
      id: true, userId: true, type: true, title: true, readAt: true, createdAt: true, emailAttempts: true, emailAttemptedAt: true,
      taskId: true, handoverId: true, contentId: true, leadId: true, projectId: true, leaveId: true,
      caseId: true, expenseId: true, purchaseId: true, serviceId: true, incidentId: true, documentId: true, releaseId: true, meetingId: true, payslipId: true, salesInvoiceId: true,
      user: { select: { id: true, email: true, displayName: true, status: true, emailNotifications: true } },
    },
  });

  const tooOld = rows.filter((r) => isTooOld(r.createdAt, now)).map((r) => r.id);
  if (tooOld.length) {
    await db.notification.updateMany({ where: { id: { in: tooOld }, emailStatus: "PENDING" }, data: { emailStatus: "SKIPPED", emailError: "Too old to email" } });
    result.skipped += tooOld.length;
  }

  const skipBuckets = new Map<string, string[]>();
  const sendable: typeof rows = [];
  for (const r of rows) {
    if (tooOld.includes(r.id)) continue;
    const why = skipReason(r, r.user);
    if (why) {
      const text = SKIP_TEXT[why];
      skipBuckets.set(text, [...(skipBuckets.get(text) ?? []), r.id]);
      continue;
    }
    if (isDue(r, now)) sendable.push(r);
  }
  for (const [text, ids] of Array.from(skipBuckets)) {
    await db.notification.updateMany({ where: { id: { in: ids }, emailStatus: "PENDING" }, data: { emailStatus: "SKIPPED", emailError: text } });
    result.skipped += ids.length;
  }

  const byUser = new Map<string, typeof rows>();
  for (const r of sendable) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);

  const base = appBaseUrl();
  for (const group of Array.from(byUser.values())) {
    // Claim each row (guarded on PENDING) so a second process, or an overlapping run, cannot send it twice.
    const claimed: typeof rows = [];
    for (const r of group) {
      const res = await db.notification.updateMany({
        where: { id: r.id, emailStatus: "PENDING" },
        data: { emailStatus: "SENDING", emailAttemptedAt: now, emailAttempts: { increment: 1 } },
      });
      if (res.count === 1) claimed.push(r);
    }
    if (claimed.length === 0) continue;

    const user = claimed[0].user;
    const items: EmailItem[] = claimed.map((r) => ({
      title: r.title,
      kindLabel: notificationKind(r).label,
      url: absoluteUrl(base, notificationPath(r)),
    }));
    const mail = renderNotificationEmail({
      name: user.displayName,
      items,
      inboxUrl: absoluteUrl(base, "/notifications"),
      settingsUrl: absoluteUrl(base, "/settings"),
    });

    try {
      await sendMail(cfg, { to: user.email, subject: mail.subject, text: mail.text, html: mail.html });
      await db.notification.updateMany({
        where: { id: { in: claimed.map((r) => r.id) } },
        data: { emailStatus: "SENT", emailedAt: new Date(), emailError: null },
      });
      result.sent += claimed.length;
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      const permanent = isPermanentFailure(e);
      for (const r of claimed) {
        const next = statusAfterFailure(r.emailAttempts + 1, permanent);
        await db.notification.update({ where: { id: r.id }, data: { emailStatus: next, emailError: message } });
        if (next === "FAILED") result.failed += 1; else result.retrying += 1;
      }
      console.error(`[mail] send failed (${claimed.length} notification(s)): ${message}`);
      // A connection-level failure (no SMTP reply code) means the server is unreachable: stop this pass
      // instead of waiting out a timeout for every remaining person. Unclaimed rows stay PENDING.
      if (smtpCodeOf(e) === undefined) break;
    }
  }
  return result;
}

export async function emailQueueStats(now: Date = new Date()) {
  const day = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [pending, sent24h, failed24h] = await Promise.all([
    db.notification.count({ where: { emailStatus: { in: ["PENDING", "SENDING"] } } }),
    db.notification.count({ where: { emailStatus: "SENT", emailedAt: { gte: day } } }),
    db.notification.count({ where: { emailStatus: "FAILED", createdAt: { gte: day } } }),
  ]);
  return { pending, sent24h, failed24h };
}
