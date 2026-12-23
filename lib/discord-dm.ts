import type { DiscordConfig } from "./discord-api";
import { db } from "./db";
import { classifyNotification, type SendResult } from "./delivery-policy";
import { queueDelivery, type OutgoingMessage, type Sender } from "./delivery-server";
import { MAX_EMAIL_AGE_MS } from "./mail-policy";
import { absoluteUrl } from "./mail-template";

/**
 * Discord direct messages: copies of in-app notifications for people who linked their account and left messages on.
 * What a message may say is decided in lib/delivery-policy.ts, never here.
 */
const API = "https://discord.com/api/v10";
const SUPPRESS_EMBEDS = 1 << 2;
const SEEN_WINDOW = 500;

/** Titles are plain text: show formatting characters as they are. (Mentions are also switched off in the request.) */
export function escapeDiscord(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/([\\*_~`|<>[\]()#@:-])/g, "\\$1").slice(0, 1000);
}

/** Under "A task was assigned to you". Handled by lib/discord-commands.ts, which checks again who may do what. */
const taskButtons = (id: string) => [
  { type: 2, style: 3, label: "I have seen it", custom_id: `task:ack:${id}` },
  { type: 2, style: 2, label: "Something is stopping me", custom_id: `task:block:${id}` },
];

/** `buttons`: only when Discord can call us back (DISCORD_PUBLIC_KEY is set). */
export function dmPayload(m: OutgoingMessage, base: string | null, buttons = false): Record<string, unknown> {
  const extra = buttons && m.newTaskId ? taskButtons(m.newTaskId) : [];
  const url = absoluteUrl(base ?? "", m.path);
  return {
    content: escapeDiscord(m.text),
    allowed_mentions: { parse: [] },
    flags: SUPPRESS_EMBEDS,
    // Discord drops a second message with the same nonce for a few minutes: covers a crash between sending and recording it.
    nonce: m.id.slice(0, 25), enforce_nonce: true,
    ...(url && url.length <= 512 ? { components: [{ type: 1, components: [...extra, { type: 2, style: 5, label: "Open in EAK OS", url }] }] } : {}),
  };
}

type Reply = { ok: true; body: { id?: unknown } } | { ok: false; status: number; result: SendResult };

/** What a refusal from Discord means for this message. The answer itself is never kept: only its numbers. */
export function readRefusal(status: number, body: { code?: unknown; retry_after?: unknown }): SendResult {
  const code = typeof body.code === "number" ? body.code : 0;
  if (status === 429) return { kind: "limited", afterMs: Math.ceil(Number(body.retry_after) * 1000) };
  // Our own token is wrong. Every message would fail and repeated bad calls get a server blocked, so wait and lose nothing.
  if (status === 401) return { kind: "limited", afterMs: 10 * 60_000, message: "Discord does not accept the bot token" };
  if (code === 50007 || code === 50278) return { kind: "refused", message: "This person does not accept messages from the bot" };
  if (status >= 500) return { kind: "retry", message: `Discord is having problems (${status})` };
  return { kind: "refused", message: `Discord refused the message (${status}${code ? `, ${code}` : ""})` };
}

export function discordDmSender(cfg: DiscordConfig, f: typeof fetch = fetch, buttons = false): Sender {
  const post = async (path: string, payload: unknown): Promise<Reply> => {
    let res: Response;
    try {
      res = await f(`${API}${path}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000), body: JSON.stringify(payload),
        headers: { Authorization: `Bot ${cfg.botToken}`, "Content-Type": "application/json", "User-Agent": `DiscordBot (${cfg.base}, 1)` },
      });
    } catch {
      return { ok: false, status: 0, result: { kind: "retry", message: "Discord could not be reached" } };
    }
    const body = (await res.json().catch(() => ({}))) as { id?: unknown; code?: unknown; retry_after?: unknown };
    return res.ok ? { ok: true, body } : { ok: false, status: res.status, result: readRefusal(res.status, body) };
  };

  return async (m) => {
    // Read now, not when it was queued: people unlink and switch messages off.
    const link = await db.discordUserLink.findUnique({ where: { userId: m.userId } });
    if (!link || !link.dmEnabled) return { kind: "refused", message: "Discord messages are off for this person" };
    let channel = link.dmChannelId;
    if (!channel) {
      const opened = await post("/users/@me/channels", { recipient_id: link.discordUserId });
      if (!opened.ok) return opened.result;
      if (typeof opened.body.id !== "string") return { kind: "retry", message: "Discord gave no conversation" };
      channel = opened.body.id;
      await db.discordUserLink.updateMany({ where: { id: link.id }, data: { dmChannelId: channel } });
    }
    const sent = await post(`/channels/${encodeURIComponent(channel)}/messages`, dmPayload(m, cfg.base, buttons));
    if (sent.ok) return { kind: "sent", externalId: typeof sent.body.id === "string" ? sent.body.id : undefined };
    if (sent.status === 404) {
      // The remembered conversation is gone: forget it and open a new one next time.
      await db.discordUserLink.updateMany({ where: { id: link.id }, data: { dmChannelId: null } });
      return { kind: "retry", message: "The Discord conversation was gone" };
    }
    return sent.result;
  };
}

/**
 * Queues a copy of each new unread notification of people with Discord messages on. Only notifications from after they linked, and from
 * the last day. The Notification row is written with the change itself, so nothing that creates notifications has to know about Discord.
 */
export async function queueDiscordDms(now: Date = new Date()): Promise<number> {
  const dayAgo = new Date(now.getTime() - MAX_EMAIL_AGE_MS);
  const links = await db.discordUserLink.findMany({ where: { dmEnabled: true, user: { status: "ACTIVE" } }, select: { userId: true, linkedAt: true } });
  let queued = 0;
  for (const l of links) {
    const rows = await db.notification.findMany({
      where: { userId: l.userId, readAt: null, createdAt: { gte: l.linkedAt > dayAgo ? l.linkedAt : dayAgo }, deliveries: { none: { channel: "DISCORD_DM" } } },
      orderBy: { createdAt: "asc" }, take: SEEN_WINDOW, select: { id: true, type: true },
    });
    for (const n of rows) if (classifyNotification(n.type) !== "NEVER" && (await queueDelivery(db, n, "DISCORD_DM"))) queued += 1;
  }
  return queued;
}
