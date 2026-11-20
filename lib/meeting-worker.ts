import { describeGoogle } from "./google-calendar";
import { loadGoogleConfigAsync } from "./google-config-server";
import { runMeetingReminders, runMeetingSync } from "./meeting-sync-server";

/**
 * Started once when the server boots (see instrumentation.ts), like the mail and escalation workers.
 * MEETING_JOB=off stops it. Every 30 seconds: send changed meetings to Google, then remind people about meetings starting soon.
 */
const INTERVAL_MS = 30_000;
const g = globalThis as unknown as { __eakosMeetingWorker?: NodeJS.Timeout };

export function startMeetingWorker() {
  if (g.__eakosMeetingWorker) return;
  if ((process.env.MEETING_JOB ?? "on").toLowerCase() === "off") {
    console.log("[meetings] Job is off (MEETING_JOB=off). Meetings are kept in the portal only, with no calendar invites or reminders.");
    return;
  }
  loadGoogleConfigAsync().then((c) => describeGoogle(c)).then((d) => console.log(d.on ? `[meetings] Google Calendar on: events are created on ${d.calendarUser} via ${d.account}.` : "[meetings] Google Calendar is not set up. Meetings stay in the portal, with no Meet link or invites. An administrator can connect an account at Admin, Google Calendar."))
    .catch(() => undefined);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const s = await runMeetingSync();
      if (s.synced || s.failed) console.log(`[meetings] calendar: sent ${s.synced}, failed ${s.failed}`);
      const n = await runMeetingReminders();
      if (n) console.log(`[meetings] reminders sent for ${n} meeting(s)`);
    } catch (e) {
      console.error("[meetings] pass failed:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  g.__eakosMeetingWorker = setInterval(tick, INTERVAL_MS);
  g.__eakosMeetingWorker.unref?.();
  const first = setTimeout(tick, 10_000);
  first.unref?.();
}
