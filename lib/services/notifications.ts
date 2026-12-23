import type { Prisma } from "@prisma/client";

/**
 * In-app notifications about a task, one per person, never to the person who acted. Call inside the transaction that makes the change:
 * the email copy (and later Discord) is delivered from these rows afterwards, so a rolled-back change notifies nobody.
 * Titles are generic on purpose. Never put a reason, a comment or a client name in one.
 */
export async function notifyAboutTask(
  tx: Prisma.TransactionClient,
  n: { taskId: string; actorId: string; to: Iterable<string>; type: string; title: string },
): Promise<void> {
  const people = new Set(n.to);
  people.delete(n.actorId);
  for (const userId of people) await tx.notification.create({ data: { userId, type: n.type, title: n.title, taskId: n.taskId } });
}
