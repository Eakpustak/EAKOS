import { ageLabel } from "./handovers";

/**
 * V3 slice 4.2: who is told about stalled work, and when. Pure: no DB, no clock (`now` is passed in), no session.
 *
 * Two levels per item. Level 1 is reached at the limit from `lib/sla.ts`: the OWNER is told. Level 2 is reached at ESCALATION_FACTOR times the
 * limit: the HEAD is told, and only if the head is someone other than the owner. Each (kind, item, level, clockStart) is sent once: the
 * caller passes the keys already sent and this returns only what is missing, so running it every minute never repeats a notice. New activity
 * moves `clockStart`, which starts a new episode.
 *
 * If both levels are already due and nothing was sent (the job was down, or a limit was lowered), the owner notice goes first and the head
 * notice follows in the same run, in that order.
 *
 * Titles say what is overdue and since when and nothing else: no client, title, name or amount (RULES 3). A notification is not an
 * acknowledgement and not access: the page it links to still decides who may open it.
 */
export const ESCALATION_FACTOR = 2;
export type EscalationKind = "handover" | "deal" | "project";
export type EscalationLevel = 1 | 2;

export type Candidate = {
  kind: EscalationKind;
  itemId: string;
  /** Start of the wait: handover `sentAt`, or the deal's or project's last activity. */
  clockStart: Date;
  /** The limit for this item, in milliseconds. A non-positive or non-finite value skips the item. */
  limitMs: number;
  /** Active owner, or null when the owner is gone or inactive (then the heads are told at level 1). */
  ownerId: string | null;
  /** Active heads responsible for the item. */
  headIds: string[];
};

export type Planned = {
  kind: EscalationKind;
  itemId: string;
  level: EscalationLevel;
  clockStart: Date;
  recipientIds: string[];
  type: string;
  title: string;
};

export function levelReached(clockStart: Date, now: Date, limitMs: number): 0 | 1 | 2 {
  if (!(limitMs > 0) || !Number.isFinite(limitMs)) return 0;
  const waited = now.getTime() - clockStart.getTime();
  if (waited >= limitMs * ESCALATION_FACTOR) return 2;
  return waited >= limitMs ? 1 : 0;
}

export const escalationKey = (kind: string, itemId: string, level: number, clockStart: Date): string => `${kind}|${itemId}|${level}|${clockStart.toISOString()}`;

const WHAT: Record<EscalationKind, { l1: string; l2: string }> = {
  handover: { l1: "A handover has waited for acknowledgement for", l2: "Escalation: a handover has waited, unacknowledged, for" },
  deal: { l1: "A deal has had no activity for", l2: "Escalation: a deal has had no activity for" },
  project: { l1: "A project has had no update for", l2: "Escalation: a project has had no update for" },
};

export function escalationTitle(kind: EscalationKind, level: EscalationLevel, clockStart: Date, now: Date): string {
  const text = level === 1 ? WHAT[kind].l1 : WHAT[kind].l2;
  return `${text} ${ageLabel(clockStart, now)} (since ${clockStart.toISOString().slice(0, 10)})`;
}

/** The reference column a notification needs so that it links to the record. Deals link through `leadId` (the lead page redirects to the deal). */
export function escalationLink(kind: EscalationKind, itemId: string): { handoverId: string } | { leadId: string } | { projectId: string } {
  return kind === "handover" ? { handoverId: itemId } : kind === "deal" ? { leadId: itemId } : { projectId: itemId };
}

const uniq = (ids: string[]) => [...new Set(ids)];

export function planEscalations(candidates: Candidate[], now: Date, alreadySent: ReadonlySet<string>): Planned[] {
  const out: Planned[] = [];
  const sorted = [...candidates].sort((a, b) => a.clockStart.getTime() - b.clockStart.getTime() || a.kind.localeCompare(b.kind) || a.itemId.localeCompare(b.itemId));
  for (const c of sorted) {
    const reached = levelReached(c.clockStart, now, c.limitMs);
    if (reached === 0) continue;
    const heads = uniq(c.headIds).filter((h) => h !== c.ownerId);
    const add = (level: EscalationLevel, recipientIds: string[]) => {
      if (recipientIds.length === 0 || alreadySent.has(escalationKey(c.kind, c.itemId, level, c.clockStart))) return;
      out.push({ kind: c.kind, itemId: c.itemId, level, clockStart: c.clockStart, recipientIds, type: `escalation.${c.kind}.l${level}`, title: escalationTitle(c.kind, level, c.clockStart, now) });
    };
    add(1, c.ownerId ? [c.ownerId] : uniq(c.headIds));
    if (reached === 2) add(2, heads);
  }
  return out;
}

/** How often the worker looks, in milliseconds: ESCALATION_INTERVAL_SECONDS clamped to 5..3600, default 300. */
export function escalationIntervalMs(raw: string | undefined): number {
  const n = Number(raw);
  const s = Number.isFinite(n) && n > 0 ? Math.min(3600, Math.max(5, Math.floor(n))) : 300;
  return s * 1000;
}
