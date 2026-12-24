/**
 * What may leave EAKOS for an outside channel (Discord), and when to try again. Pure.
 *
 * The class of a notification is fixed here, in code. No setting, channel mapping or administrator can loosen it. A type nobody has
 * classified is CONFIDENTIAL: a new feature is private until someone decides otherwise.
 *
 *  - PUBLIC: company news. DEPARTMENT: operational news for a team. PERSONAL: work addressed to one person. All show their title.
 *  - CONFIDENTIAL: HR, pay and money. Only "you have a private update", linking to the inbox, so not even the subject is revealed.
 *  - NEVER: account security. Not sent at all.
 */
export type DeliveryClass = "PUBLIC" | "DEPARTMENT" | "PERSONAL" | "CONFIDENTIAL" | "NEVER";

const BY_AREA: Record<string, DeliveryClass> = {
  account: "NEVER",
  content: "PUBLIC",
  incident: "DEPARTMENT", release: "DEPARTMENT",
  task: "PERSONAL", handover: "PERSONAL", lead: "PERSONAL", deal: "PERSONAL", project: "PERSONAL", meeting: "PERSONAL", feasibility: "PERSONAL",
  service: "PERSONAL", equipment: "PERSONAL",
  leave: "CONFIDENTIAL", payslip: "CONFIDENTIAL", document: "CONFIDENTIAL", review: "CONFIDENTIAL", case: "CONFIDENTIAL",
  approval: "CONFIDENTIAL", expense: "CONFIDENTIAL", purchase: "CONFIDENTIAL", "sales-invoice": "CONFIDENTIAL",
};

/** `escalation.<what>.l1` is as private as the thing that is waiting. */
export function classifyNotification(type: string): DeliveryClass {
  const [first, second] = type.split(".");
  const area = first === "escalation" ? second ?? "" : first;
  return Object.prototype.hasOwnProperty.call(BY_AREA, area) ? BY_AREA[area] : "CONFIDENTIAL";
}

export const PRIVATE_NOTICE = "You have a private update in EAK OS. Open it there to see the details.";

/** The only text a channel ever receives. `path` is inside EAK OS; a confidential one goes to the inbox, because the address alone would say what it is. */
export function deliveryText(n: { type: string; title: string; path: string | null }): { text: string; path: string } | null {
  const c = classifyNotification(n.type);
  if (c === "NEVER") return null;
  if (c === "CONFIDENTIAL") return { text: PRIVATE_NOTICE, path: "/notifications" };
  return { text: n.title, path: n.path ?? "/notifications" };
}

export const MAX_DELIVERY_ATTEMPTS = 6;
/** A claim older than this belongs to a process that died; the row is tried again. */
export const CLAIM_LEASE_MS = 5 * 60_000;
export const DELIVERY_BATCH = 50;
const BACKOFF_MIN = [1, 5, 15, 60, 240];

/** Wait after the nth failed try. */
export function deliveryDelayMs(attemptsMade: number): number {
  return BACKOFF_MIN[Math.min(Math.max(1, Math.floor(attemptsMade)), BACKOFF_MIN.length) - 1] * 60_000;
}

export type SendResult =
  | { kind: "sent"; externalId?: string }
  /** A temporary problem: try again later. */
  | { kind: "retry"; message: string }
  /** The service asked us to slow down: wait as told, and do not count it as a failed try. */
  | { kind: "limited"; afterMs: number; message?: string }
  /** Trying again cannot help (for example, direct messages are switched off). */
  | { kind: "refused"; message: string };

export type DeliveryUpdate = { status: "DELIVERED" | "RETRY" | "FAILED"; nextAttemptAt?: Date; countsAsTry: boolean; error: string | null };

/** `attemptsMade` includes the try that just ended. */
export function afterSend(r: SendResult, attemptsMade: number, now: Date): DeliveryUpdate {
  if (r.kind === "sent") return { status: "DELIVERED", countsAsTry: true, error: null };
  if (r.kind === "limited") {
    const wait = Number.isFinite(r.afterMs) ? Math.min(Math.max(r.afterMs, 1000), 60 * 60_000) : 60_000;
    return { status: "RETRY", nextAttemptAt: new Date(now.getTime() + wait), countsAsTry: false, error: r.message ?? "Rate limited" };
  }
  const error = r.message.slice(0, 300);
  if (r.kind === "refused" || attemptsMade >= MAX_DELIVERY_ATTEMPTS) return { status: "FAILED", countsAsTry: true, error };
  return { status: "RETRY", nextAttemptAt: new Date(now.getTime() + deliveryDelayMs(attemptsMade)), countsAsTry: true, error };
}
