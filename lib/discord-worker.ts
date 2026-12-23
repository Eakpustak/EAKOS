import { deliverPending } from "./delivery-server";
import { loadDiscordConfig } from "./discord-api";
import { loadInteractionConfig } from "./discord-interactions";
import { discordDmSender, queueDiscordDms } from "./discord-dm";

/**
 * Sends Discord direct messages, started once when the server boots (instrumentation.ts), like the mail worker. It runs only with
 * DISCORD_JOB=on and all Discord settings present. It touches only Discord deliveries; email is separate.
 */
const INTERVAL_MS = 15_000;
const g = globalThis as unknown as { __eakosDiscordWorker?: NodeJS.Timeout };

export function discordJobOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.DISCORD_JOB ?? "").trim().toLowerCase() === "on" && loadDiscordConfig(env) !== null;
}

export function startDiscordWorker() {
  if (g.__eakosDiscordWorker || !discordJobOn()) return;
  const send = discordDmSender(loadDiscordConfig()!, fetch, loadInteractionConfig() !== null);
  console.log("[discord] Direct messages on");
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await queueDiscordDms();
      const r = await deliverPending("DISCORD_DM", send);
      if (r.sent || r.failed || r.limited) console.log(`[discord] sent ${r.sent}, failed ${r.failed}, retrying ${r.retrying}, cancelled ${r.cancelled}${r.limited ? ", paused by Discord" : ""}`);
    } catch (e) {
      // The name only: a database error can quote the row.
      console.error("[discord] worker pass failed:", e instanceof Error ? e.name : "error");
    } finally {
      running = false;
    }
  };
  g.__eakosDiscordWorker = setInterval(tick, INTERVAL_MS);
  g.__eakosDiscordWorker.unref?.();
}
