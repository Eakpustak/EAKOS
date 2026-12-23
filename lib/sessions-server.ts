import type { Prisma } from "@prisma/client";

/**
 * End every sign-in of one person that began before now, including a Google sign-in that is half done. Their password, two-step
 * sign-in and linked Google account stay as they are. Call inside the transaction that also writes the audit row.
 */
export async function endSessions(tx: Prisma.TransactionClient, userId: string, now: Date = new Date()): Promise<void> {
  await tx.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });
  await tx.googleLoginTicket.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
}
