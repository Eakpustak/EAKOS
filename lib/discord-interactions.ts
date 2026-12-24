import { createPublicKey, verify } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { loadDiscordConfig, type DiscordConfig } from "./discord-api";
import type { SessionUser } from "./tasks";
import { mustSetUpTwoStep } from "./two-step";

/**
 * Commands, buttons and forms used in Discord, received over HTTP. This file knows the protocol: signatures, who is asking, repeats and
 * the time limit. What each command does is in lib/discord-commands.ts, and the rules are in lib/services.
 *
 * Repeats and crashes: each interaction is claimed with a lease and its answer is stored. A repeat of a finished one gets the stored
 * answer and runs nothing. If a process died halfway, a repeat takes over after the lease. That is safe because every write a command
 * makes is harmless to run twice (a task is created under the interaction's own id; confirming or blocking twice changes nothing).
 */
export const MAX_INTERACTION_BYTES = 64 * 1024;
export const LEASE_MS = 30_000;
/** Discord drops the request after 3 seconds. */
export const ANSWER_WITHIN_MS = 2_000;
const MAX_SKEW_SEC = 300;
const PER_MINUTE = 20;
const MAX_ATTEMPTS = 3;
const EPHEMERAL = 64;

export type InteractionConfig = DiscordConfig & { publicKey: string };
export function loadInteractionConfig(env: Record<string, string | undefined> = process.env): InteractionConfig | null {
  const c = loadDiscordConfig(env), publicKey = (env.DISCORD_PUBLIC_KEY ?? "").trim().toLowerCase();
  return c && /^[0-9a-f]{64}$/.test(publicKey) ? { ...c, publicKey } : null;
}

/** Ed25519 over timestamp + the exact bytes received. An old timestamp is refused, so a captured request cannot be replayed later. */
export function signatureValid(publicKey: string, h: { signature: string | null; timestamp: string | null }, rawBody: string, now: number = Date.now()): boolean {
  if (!h.signature || !h.timestamp || !/^[0-9a-f]{128}$/i.test(h.signature) || !/^\d{1,12}$/.test(h.timestamp)) return false;
  if (Math.abs(now / 1000 - Number(h.timestamp)) > MAX_SKEW_SEC) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "hex")]), format: "der", type: "spki" });
    return verify(null, Buffer.from(h.timestamp + rawBody), key, Buffer.from(h.signature, "hex"));
  } catch { return false; }
}

export type Interaction = {
  id: string; type: number; application_id: string; token: string; guild_id?: string;
  member?: { user?: { id?: string } }; user?: { id?: string };
  data?: Record<string, unknown>;
};
export type Answer = { type: number; data?: Record<string, unknown> };
export type CommandContext = { user: SessionUser; interaction: Interaction; base: string };
export type CommandHandler = (c: CommandContext) => Promise<Answer>;

/** An answer only the person who asked can see. */
export function say(content: string, components?: unknown[]): Answer {
  return { type: 4, data: { content: content.slice(0, 1900), flags: EPHEMERAL, allowed_mentions: { parse: [] }, ...(components?.length ? { components } : {}) } };
}

const NOT_LINKED = "Your Discord account is not linked to EAK OS. Open Account settings in EAK OS and choose Link Discord account.";
const WORKING = "Still working on that. Check EAK OS in a moment.";
const BROKE = "That did not work. Nothing may have been saved; please check in EAK OS.";

/** The person behind a Discord account, read fresh every time: active, linked, not on a temporary password, and set up as their role requires. */
export async function personBehind(discordUserId: string): Promise<SessionUser | null> {
  const link = await db.discordUserLink.findUnique({ where: { discordUserId }, select: { user: { include: { memberships: { include: { department: true } } } } } });
  return link && link.user.status === "ACTIVE" && !link.user.mustChangePassword && !mustSetUpTwoStep(link.user) ? link.user : null;
}

const kindOf = (i: Interaction): string => {
  const d = i.data ?? {};
  const name = i.type === 2 ? String(d.name ?? "") : String(d.custom_id ?? "").split(":").slice(0, 2).join(":");
  return `${i.type}:${name}`.slice(0, 60);
};

type Claim = { run: true; lease: Date } | { run: false; answer: Answer };
async function claim(i: Interaction, discordUserId: string, now: Date): Promise<Claim> {
  await db.discordInteraction.createMany({ data: [{ id: i.id, discordUserId, kind: kindOf(i), createdAt: now }], skipDuplicates: true });
  const lease = new Date(now.getTime() + LEASE_MS);
  const got = await db.discordInteraction.updateMany({
    where: { id: i.id, discordUserId, attempts: { lt: MAX_ATTEMPTS }, OR: [{ state: { in: ["RECEIVED", "RETRY"] } }, { state: "PROCESSING", leaseUntil: { lt: now } }] },
    data: { state: "PROCESSING", leaseUntil: lease, attempts: { increment: 1 } },
  });
  if (got.count === 1) return { run: true, lease };
  const row = await db.discordInteraction.findUnique({ where: { id: i.id } });
  if (row?.state === "COMPLETED" && row.discordUserId === discordUserId && row.result) return { run: false, answer: row.result as unknown as Answer };
  return { run: false, answer: say(row?.state === "PROCESSING" ? WORKING : BROKE) };
}

/** Runs the handler once and stores its answer. Never throws. */
async function runClaimed(ctx: CommandContext, handler: CommandHandler, lease: Date): Promise<Answer> {
  const mine = { id: ctx.interaction.id, state: "PROCESSING", leaseUntil: lease };
  try {
    const answer = await handler(ctx);
    await db.discordInteraction.updateMany({ where: mine, data: { state: "COMPLETED", leaseUntil: null, result: answer as unknown as Prisma.InputJsonValue } });
    return answer;
  } catch (e) {
    // The name only: an error message can quote what someone typed.
    console.error(`[discord] ${kindOf(ctx.interaction)} failed:`, e instanceof Error ? e.name : "error");
    const row = await db.discordInteraction.findUnique({ where: { id: ctx.interaction.id }, select: { attempts: true } }).catch(() => null);
    await db.discordInteraction.updateMany({ where: mine, data: { state: (row?.attempts ?? MAX_ATTEMPTS) >= MAX_ATTEMPTS ? "FAILED" : "RETRY", leaseUntil: null } }).catch(() => undefined);
    return say(BROKE);
  }
}

export type InteractionDeps = {
  cfg: InteractionConfig;
  handle: CommandHandler;
  /** Suggestions while typing (read only, not recorded). */
  suggest: CommandHandler;
  /** Sends the real answer after a "working on it". */
  followUp: (i: Interaction, a: Answer) => Promise<void>;
  now?: () => Date;
  answerWithinMs?: number;
};

/** `null` means the request is not for this app or server: refuse it. The signature must already be verified. */
export async function handleInteraction(i: Interaction, d: InteractionDeps): Promise<Answer | null> {
  if (i.type === 1) return { type: 1 };
  if (i.application_id !== d.cfg.applicationId || (i.guild_id && i.guild_id !== d.cfg.guildId)) return null;
  const discordUserId = i.member?.user?.id ?? i.user?.id;
  if (typeof i.id !== "string" || !/^\d{15,22}$/.test(i.id) || typeof discordUserId !== "string") return null;
  const now = (d.now ?? (() => new Date()))();

  const user = await personBehind(discordUserId);
  if (i.type === 4) return user ? d.suggest({ user, interaction: i, base: d.cfg.base }) : { type: 8, data: { choices: [] } };
  if (!user) return say(NOT_LINKED);

  const recent = await db.discordInteraction.count({ where: { discordUserId, id: { not: i.id }, createdAt: { gte: new Date(now.getTime() - 60_000) } } });
  if (recent >= PER_MINUTE) return say("That is a lot at once. Wait a minute and try again.");

  const c = await claim(i, discordUserId, now);
  if (!c.run) return c.answer;
  const work = runClaimed({ user, interaction: i, base: d.cfg.base }, d.handle, c.lease);

  // A form has to be opened at once; it cannot come after "working on it". Forms do no work, so they never get here late.
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((r) => { timer = setTimeout(() => r("late"), d.answerWithinMs ?? ANSWER_WITHIN_MS); });
  const first = await Promise.race([work, late]);
  clearTimeout(timer);
  if (first !== "late") return first;
  void work.then((a) => d.followUp(i, a)).catch((e) => console.error("[discord] late answer failed:", e instanceof Error ? e.name : "error"));
  return { type: 5, data: { flags: EPHEMERAL } };
}

/** Housekeeping: work nobody finished is closed once Discord would no longer accept an answer, and rows go after a day. */
export async function tidyInteractions(now: Date = new Date()): Promise<number> {
  await db.discordInteraction.updateMany({
    where: { OR: [{ state: { in: ["RECEIVED", "RETRY"] } }, { state: "PROCESSING", leaseUntil: { lt: now } }], createdAt: { lt: new Date(now.getTime() - 15 * 60_000) } },
    data: { state: "FAILED", leaseUntil: null },
  });
  return (await db.discordInteraction.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 86_400_000) } } })).count;
}

/** Replaces "working on it" with the answer. The token in the address is a secret, so nothing about a failure is logged but its number. */
export function followUpWith(cfg: InteractionConfig, f: typeof fetch = fetch): InteractionDeps["followUp"] {
  return async (i, a) => {
    const res = await f(`https://discord.com/api/v10/webhooks/${cfg.applicationId}/${encodeURIComponent(i.token)}/messages/@original`, {
      method: "PATCH", redirect: "error", signal: AbortSignal.timeout(8000), body: JSON.stringify(a.data ?? {}),
      headers: { "Content-Type": "application/json", "User-Agent": `DiscordBot (${cfg.base}, 1)` },
    });
    if (!res.ok) console.error(`[discord] late answer refused (${res.status})`);
  };
}
