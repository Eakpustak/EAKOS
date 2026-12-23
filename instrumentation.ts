/** Runs once when the Node server starts. Starts the notification email worker (no-op without SMTP settings) and the escalation check for stalled work. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startMailWorker } = await import("./lib/mail-worker");
    startMailWorker();
    const { startEscalationWorker } = await import("./lib/escalation-worker");
    startEscalationWorker();
    const { startMeetingWorker } = await import("./lib/meeting-worker");
    startMeetingWorker();
    const { startHousekeepingWorker } = await import("./lib/housekeeping-worker");
    startHousekeepingWorker();
    const { startDiscordWorker } = await import("./lib/discord-worker");
    startDiscordWorker();
  }
}
