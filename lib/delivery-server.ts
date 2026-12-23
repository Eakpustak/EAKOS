import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { afterSend, classifyNotification, CLAIM_LEASE_MS, DELIVERY_BATCH, deliveryText, type SendResult } from "./delivery-policy";
import { isTooOld } from "./mail-policy";
import { notificationPath } from "./notification-link";

/**
 * The delivery queue: copies of in-app notifications for channels other than email. Email keeps its own working outbox on Notification
 * (lib/notification-email.ts); the two never touch each other's rows.
 *
 * A copy is a courtesy. The in-app notification is the record, so a delivery that fails or is cancelled loses nothing. Sending is "at
 * least once": if the process dies between sending and recording it, the row is sent again. Senders should pass `id` to the outside
 * service as its duplicate key.
 */
export type DeliveryChannel = "DISCORD_DM";
export type OutgoingMessage = { id: string; userId: string; text: string; path: string; /** The task just given to this person, if that is what this is about. */ newTaskId?: string | null };
export type Sender = (m: OutgoingMessage) => Promise<SendResult>;
export type DeliveryPass = { sent: number; retrying: number; failed: number; cancelled: number; limited: boolean };

/** Queue one copy. Queuing twice is harmless. Returns false for something that must never leave EAK OS. */
export async function queueDelivery(tx: Prisma.TransactionClient, n: { id: string; type: string }, channel: DeliveryChannel): Promise<boolean> {
  if (classifyNotification(n.type) === "NEVER") return false;
  await tx.notificationDelivery.createMany({ data: [{ notificationId: n.id, channel }], skipDuplicates: true });
  return true;
}

export async function deliverPending(channel: DeliveryChannel, send: Sender, now: () => Date = () => new Date()): Promise<DeliveryPass> {
  const out: DeliveryPass = { sent: 0, retrying: 0, failed: 0, cancelled: 0, limited: false };

  // Claims left behind by a process that died.
  await db.notificationDelivery.updateMany({
    where: { channel, status: "PROCESSING", claimedAt: { lt: new Date(now().getTime() - CLAIM_LEASE_MS) } },
    data: { status: "RETRY", claimedAt: null },
  });

  const due = await db.notificationDelivery.findMany({
    where: { channel, status: { in: ["PENDING", "RETRY"] }, nextAttemptAt: { lte: now() } },
    orderBy: { nextAttemptAt: "asc" }, take: DELIVERY_BATCH, select: { id: true },
  });

  for (const { id } of due) {
    // Only the worker whose guarded update counts 1 owns the row, and only while its own claim time is still on it.
    const claimedAt = now();
    const claim = await db.notificationDelivery.updateMany({
      where: { id, status: { in: ["PENDING", "RETRY"] }, nextAttemptAt: { lte: claimedAt } },
      data: { status: "PROCESSING", claimedAt, attempts: { increment: 1 } },
    });
    if (claim.count !== 1) continue;
    const mine = { id, status: "PROCESSING", claimedAt };

    const row = await db.notificationDelivery.findUnique({ where: { id }, include: { notification: { include: { user: { select: { status: true } } } } } });
    if (!row) continue;
    const n = row.notification;
    // Checked now, not when it was queued: people leave, and things get read.
    const message = deliveryText({ type: n.type, title: n.title, path: notificationPath(n) });
    const stop = !message ? "Never sent outside EAK OS" : n.user.status !== "ACTIVE" ? "Account not active" : n.readAt ? "Already read in the app" : isTooOld(row.queuedAt, claimedAt) ? "Too old to send" : null;
    if (!message || stop) {
      const r = await db.notificationDelivery.updateMany({ where: mine, data: { status: "CANCELLED", claimedAt: null, lastError: stop } });
      out.cancelled += r.count;
      continue;
    }

    let result: SendResult;
    try {
      result = await send({ id, userId: n.userId, ...message, newTaskId: n.type === "task.assigned" ? n.taskId : null });
    } catch (e) {
      // The error text may hold an address or a token, so only its kind is kept.
      result = { kind: "retry", message: `Could not send (${e instanceof Error ? e.name : "error"})` };
    }
    const next = afterSend(result, row.attempts, now());
    const saved = await db.notificationDelivery.updateMany({
      where: mine,
      data: {
        status: next.status, claimedAt: null, lastError: next.error,
        ...(next.nextAttemptAt ? { nextAttemptAt: next.nextAttemptAt } : {}),
        ...(next.countsAsTry ? {} : { attempts: { decrement: 1 } }),
        ...(next.status === "DELIVERED" ? { deliveredAt: now(), externalId: result.kind === "sent" ? result.externalId ?? null : null } : {}),
      },
    });
    if (saved.count === 1) {
      if (next.status === "DELIVERED") out.sent += 1; else if (next.status === "FAILED") out.failed += 1; else out.retrying += 1;
    }
    // Told to slow down: stop this pass. The rest stay queued.
    if (result.kind === "limited") { out.limited = true; break; }
  }
  return out;
}

/** An administrator tries a failed delivery again. False if it is no longer failed. */
export async function retryDelivery(tx: Prisma.TransactionClient, id: string, now: Date = new Date()): Promise<boolean> {
  const r = await tx.notificationDelivery.updateMany({ where: { id, status: "FAILED" }, data: { status: "PENDING", attempts: 0, queuedAt: now, nextAttemptAt: now, lastError: null } });
  return r.count === 1;
}

/** Numbers and problems for the administrator page. No message text. */
export async function deliveryOverview(channel: DeliveryChannel, now: Date = new Date()) {
  const day = new Date(now.getTime() - 86_400_000);
  const [waiting, sent24h, failed, oldest] = await Promise.all([
    db.notificationDelivery.count({ where: { channel, status: { in: ["PENDING", "RETRY", "PROCESSING"] } } }),
    db.notificationDelivery.count({ where: { channel, status: "DELIVERED", deliveredAt: { gte: day } } }),
    db.notificationDelivery.findMany({
      where: { channel, status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 20,
      select: { id: true, createdAt: true, attempts: true, lastError: true, notification: { select: { user: { select: { displayName: true } } } } },
    }),
    db.notificationDelivery.findFirst({ where: { channel, status: { in: ["PENDING", "RETRY"] } }, orderBy: { queuedAt: "asc" }, select: { queuedAt: true, lastError: true } }),
  ]);
  return { waiting, sent24h, failed, oldest };
}
