import { describeSmtp, loadSmtpConfig } from "./mail";
import { flushNotificationEmails } from "./notification-email";

/**
 * Background sender, started once when the server process boots (see instrumentation.ts).
 * It polls the notification outbox every few seconds, so an email follows its in-app notification
 * within roughly INTERVAL_MS. If the process restarts, pending rows are simply picked up again.
 */
const INTERVAL_MS = 15_000;
const g = globalThis as unknown as { __eakosMailWorker?: NodeJS.Timeout };

export function startMailWorker() {
  if (g.__eakosMailWorker) return;
  const cfg = loadSmtpConfig();
  if (cfg) {
    const d = describeSmtp(cfg)!;
    console.log(`[mail] Email notifications on via ${d.host}:${d.port} (${d.security}), from ${d.from}`);
  } else {
    console.log("[mail] SMTP is not configured (set SMTP_HOST and SMTP_FROM). Notifications stay in-app only.");
  }

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await flushNotificationEmails();
      if (r.sent || r.failed) console.log(`[mail] sent ${r.sent}, failed ${r.failed}, retrying ${r.retrying}, skipped ${r.skipped}`);
    } catch (e) {
      console.error("[mail] worker pass failed:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  g.__eakosMailWorker = setInterval(tick, INTERVAL_MS);
  g.__eakosMailWorker.unref?.();
}
