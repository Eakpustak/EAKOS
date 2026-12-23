import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { buildLinkUrl, type DiscordConfig, type DiscordLinkApi } from "../discord-api";
import { newPkce, newState } from "../google-oauth";
import { open, seal, secretKey } from "../secret-box";
import { ServiceError } from "./errors";

/**
 * Linking a Discord account to a person. Optional, started by the person while signed in, one account each way.
 * A link says who someone is on Discord. It gives no access: every permission is still read from EAK OS.
 */
export const LINK_TTL_MS = 10 * 60_000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const EXPIRED = "That Discord link request expired or was already used. Start again.";
const TAKEN = "That Discord account is already linked to another person.";
const HAVE_ONE = "A Discord account is already linked. Unlink it first.";

const audit = (tx: Prisma.TransactionClient, userId: string, action: string, outcome: string, metadata?: Prisma.InputJsonValue) =>
  tx.auditEvent.create({ data: { actorUserId: userId, action, resourceType: "user", resourceId: userId, outcome, metadata } });

/** The Discord page to send the person to. Any earlier unfinished request of theirs stops working. */
export async function startDiscordLink(actor: { id: string }, cfg: DiscordConfig, now: Date = new Date()): Promise<string> {
  if (await db.discordUserLink.findUnique({ where: { userId: actor.id } })) throw new ServiceError("INVALID", HAVE_ONE);
  const state = newState(), { verifier, challenge } = newPkce();
  const verifierEnc = seal(verifier, secretKey());
  await db.$transaction([
    db.discordLinkState.deleteMany({ where: { OR: [{ userId: actor.id }, { expiresAt: { lt: now } }] } }),
    db.discordLinkState.create({ data: { stateHash: hash(state), userId: actor.id, verifierEnc, expiresAt: new Date(now.getTime() + LINK_TTL_MS) } }),
  ]);
  return buildLinkUrl(cfg, state, challenge);
}

/**
 * The person came back from Discord. The request must be theirs, unexpired and unused (spent here, before anything else, so it works
 * once whatever happens next). They must be in the company's server.
 */
export async function finishDiscordLink(actor: { id: string }, input: { state: string; code: string }, api: DiscordLinkApi, now: Date = new Date()): Promise<{ name: string }> {
  const refuse = async (why: string, code: "INVALID" | "FORBIDDEN" | "FAILED", message: string): Promise<never> => {
    await audit(db, actor.id, "discord.link", code === "FAILED" ? "failed" : "denied", { reason: why }).catch(() => undefined);
    throw new ServiceError(code, message);
  };
  const mine = { stateHash: hash(input.state), userId: actor.id };
  const claimed = await db.discordLinkState.updateMany({ where: { ...mine, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
  if (claimed.count !== 1) return refuse("state", "INVALID", EXPIRED);
  const row = await db.discordLinkState.findFirst({ where: mine });
  const verifier = row ? open(row.verifierEnc, secretKey()) : null;
  if (!verifier) return refuse("verifier", "INVALID", EXPIRED);
  if (!input.code) return refuse("declined", "INVALID", "Discord linking was cancelled. Nothing was linked.");

  let who: { id: string; name: string }, member: boolean;
  try {
    who = await api.identify(input.code, verifier);
    member = await api.isMember(who.id);
  } catch (e) {
    console.error("finishDiscordLink failed:", e instanceof Error ? e.message : "error");
    return refuse("discord", "FAILED", "Discord could not confirm your account. Nothing was linked; please try again.");
  }
  if (!member) return refuse("not_member", "FORBIDDEN", "That Discord account is not in the company server. Join it first, then link again.");

  try {
    await db.$transaction(async (tx) => {
      // Locks the person's row, so a link cannot slip in while an administrator is removing their access.
      const active = await tx.user.updateMany({ where: { id: actor.id, status: "ACTIVE" }, data: { updatedAt: now } });
      if (active.count !== 1) throw new ServiceError("FORBIDDEN", "Your account is not active.");
      await tx.discordUserLink.create({ data: { userId: actor.id, discordUserId: who.id, discordName: who.name } });
      await tx.discordLinkState.deleteMany({ where: { userId: actor.id } });
      await audit(tx, actor.id, "discord.link", "success");
    });
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const own = await db.discordUserLink.findUnique({ where: { userId: actor.id } });
      return refuse(own ? "has_link" : "taken", "INVALID", own ? HAVE_ONE : TAKEN);
    }
    console.error("finishDiscordLink could not save:", e instanceof Error ? e.name : "error");
    return refuse("save", "FAILED", "Your Discord account could not be linked. Please try again.");
  }
  return { name: who.name };
}

const cancelWaiting = (tx: Prisma.TransactionClient, userId: string, why: string) =>
  tx.notificationDelivery.updateMany({
    where: { channel: "DISCORD_DM", status: { in: ["PENDING", "RETRY"] }, notification: { userId } },
    data: { status: "CANCELLED", lastError: why },
  });

/** The person's own switch. Turning it off also drops messages that are still waiting. */
export async function setDiscordMessages(actor: { id: string }, on: boolean): Promise<{ changed: boolean }> {
  return db.$transaction(async (tx) => {
    const r = await tx.discordUserLink.updateMany({ where: { userId: actor.id, dmEnabled: !on }, data: { dmEnabled: on } });
    if (r.count === 0) return { changed: false };
    if (!on) await cancelWaiting(tx, actor.id, "Discord messages turned off");
    await audit(tx, actor.id, on ? "discord.messages_on" : "discord.messages_off", "success");
    return { changed: true };
  });
}

/** Removes the link, unfinished requests and waiting Discord messages. Also called when someone's access is removed. */
export async function removeDiscordLink(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  await tx.discordLinkState.deleteMany({ where: { userId } });
  await cancelWaiting(tx, userId, "Discord account unlinked");
  return (await tx.discordUserLink.deleteMany({ where: { userId } })).count > 0;
}

export async function unlinkDiscord(actor: { id: string }): Promise<{ changed: boolean }> {
  return db.$transaction(async (tx) => {
    const changed = await removeDiscordLink(tx, actor.id);
    if (changed) await audit(tx, actor.id, "discord.unlink", "success");
    return { changed };
  });
}

/** An administrator removes someone's link (a lost Discord account, for example). The person is told and can link again. */
export async function unlinkDiscordFor(admin: { id: string; systemRole: string }, userId: string): Promise<{ changed: boolean }> {
  if (admin.systemRole !== "ADMIN") throw new ServiceError("FORBIDDEN", "Only an administrator can do this.");
  return db.$transaction(async (tx) => {
    const changed = await removeDiscordLink(tx, userId);
    if (!changed) return { changed };
    if (userId !== admin.id) await tx.notification.create({ data: { userId, type: "account.discord_unlinked", title: "An administrator unlinked your Discord account" } });
    await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "discord.unlink", resourceType: "user", resourceId: userId, outcome: "success" } });
    return { changed };
  });
}
