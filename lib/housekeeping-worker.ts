import { pruneLoginAttempts } from "./login-guard-server";
import { tidyInteractions } from "./discord-interactions";
import { runInvoiceReminders } from "./invoice-reminders-server";
import { runTaskSchedules } from "./task-schedules-server";

/**
 * Small periodic chores, started once when the server boots (instrumentation.ts), like the other workers. Each job is safe to run
 * twice or late. HOUSEKEEPING_JOB=off stops it.
 */
const g = globalThis as unknown as { __eakosHousekeeping?: NodeJS.Timeout };
const INTERVAL_MS = 15 * 60_000;

type Job = { name: string; run: () => Promise<number> };
export const HOUSEKEEPING_JOBS: Job[] = [
  { name: "prune sign-in attempts", run: () => pruneLoginAttempts() },
  { name: "invoice payment reminders", run: () => runInvoiceReminders() },
  { name: "recurring tasks", run: () => runTaskSchedules() },
  { name: "old Discord requests", run: () => tidyInteractions() },
];

export async function runHousekeeping(): Promise<void> {
  for (const j of HOUSEKEEPING_JOBS) {
    try {
      const n = await j.run();
      if (n) console.log(`[housekeeping] ${j.name}: ${n}`);
    } catch (e) {
      console.error(`[housekeeping] ${j.name} failed:`, e instanceof Error ? e.message : e);
    }
  }
}

export function startHousekeepingWorker() {
  if (g.__eakosHousekeeping) return;
  if ((process.env.HOUSEKEEPING_JOB ?? "on").toLowerCase() === "off") return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runHousekeeping(); } finally { running = false; }
  };
  g.__eakosHousekeeping = setInterval(tick, INTERVAL_MS);
  g.__eakosHousekeeping.unref?.();
  const first = setTimeout(tick, 60_000);
  first.unref?.();
}
