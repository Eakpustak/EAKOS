import type { Prisma } from "@prisma/client";

/**
 * Task acknowledgement (EAKOS-PLAN D-7, the "ack" step): whoever is given a task by someone else confirms they have seen it, so an
 * assignment is never assumed to have been read. Pure: no database, no session.
 *
 *  - Asked only when the assigner and the owner are different people. Reassigning asks the new owner again.
 *  - Only the owner can confirm. Changing the status themselves also counts: they have clearly seen it.
 *  - Tasks assigned before this existed are not asked about (`ackRequired` is false on them).
 */
const OPEN = ["TODO", "IN_PROGRESS", "BLOCKED"] as const;
type Ack = { ackRequired: boolean; acknowledgedAt: Date | null; status: string };

/** The fields to store whenever a task gets an owner. */
export const ackOnAssign = (assignerId: string, assigneeId: string) => ({ ackRequired: assignerId !== assigneeId, acknowledgedAt: null });

/** Still waiting for the owner to confirm. A finished or cancelled task waits for nothing. */
export const ackPending = (t: Ack) => t.ackRequired && !t.acknowledgedAt && (OPEN as readonly string[]).includes(t.status);

export const canAcknowledge = (userId: string, t: Ack & { assigneeId: string }) => t.assigneeId === userId && ackPending(t);

/** The same rule as `ackPending`, as a filter. */
export const ackPendingWhere = { ackRequired: true, acknowledgedAt: null, status: { in: [...OPEN] } } satisfies Prisma.TaskWhereInput;

/** Who is told: the creator and whoever last handed the task over, never the person confirming. */
export function ackNotifyIds(ownerId: string, creatorId: string, lastAssignerId: string | null): string[] {
  return [...new Set([creatorId, lastAssignerId])].filter((x): x is string => !!x && x !== ownerId);
}
