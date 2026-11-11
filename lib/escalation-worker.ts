import { runEscalations } from "./escalation-server";
import { escalationIntervalMs } from "./escalation";

/**
 * Background check for stalled work, started once when the server boots (see instrumentation.ts), in the same way as the mail worker.
 * It is safe to run more than once at a time or after a restart: the unique key in `Escalation` stops a repeated notice.
 * ESCALATION_INTERVAL_SECONDS (5 to 3600, default 300) sets how often it looks; ESCALATION_JOB=off stops it.
 */
const g = globalThis as unknown as { __eakosEscalationWorker?: NodeJS.Timeout };

export function startEscalationWorker() {
  if (g.__eakosEscalationWorker) return;
  if ((process.env.ESCALATION_JOB ?? "on").toLowerCase() === "off") {
    console.log("[escalation] Job is off (ESCALATION_JOB=off). Stalled work is shown but nobody is notified.");
    return;
  }
  const interval = escalationIntervalMs(process.env.ESCALATION_INTERVAL_SECONDS);
  console.log(`[escalation] Checking for stalled work every ${interval / 1000}s.`);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runEscalations();
      if (r.sent || r.failed.length) console.log(`[escalation] sent ${r.sent}, skipped ${r.skipped}, failed: ${r.failed.join(", ") || "none"}`);
    } catch (e) {
      console.error("[escalation] pass failed:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  g.__eakosEscalationWorker = setInterval(tick, interval);
  g.__eakosEscalationWorker.unref?.();
  const first = setTimeout(tick, Math.min(interval, 30_000));
  first.unref?.();
}
