/**
 * V3 slice 5.2: who owns a new website enquiry. Pure: rows in, one decision out. No imports, so enquiry.ts, the server store and the
 * settings page share one rule and the tests need no database.
 *
 * Order: (1) the fixed owner for the source, if set and still an active, un-paused Sales member; (2) round robin over active,
 * un-paused Sales members, in user-id order, continuing after the last person given an enquiry; (3) the Sales head (lowest id, paused or
 * not, because a paused head is still better than losing the enquiry); (4) nobody, and the caller refuses the enquiry.
 * UNCONFIRMED: heads take part in the rotation like any member; a fixed owner who is paused is skipped, not obeyed.
 */

export const PAUSED_KEY = "intake.paused";
export const POINTER_KEY = "intake.pointer";
export const fixedKey = (source: string) => `intake.fixed.${source}`;

export type AssignInput = {
  /** Active members of Sales & Marketing (heads included). */
  memberIds: string[];
  /** Active heads of Sales & Marketing. */
  headIds: string[];
  pausedIds: string[];
  fixedOwnerId: string | null;
  /** The member who got the previous round-robin enquiry. */
  pointer: string | null;
};
export type Assignment = { ownerId: string; reason: "fixed" | "round_robin" | "head_fallback"; /** New pointer to save, or null to leave it alone. */ nextPointer: string | null };

/** The Sales head with the lowest user id, or null. Stable, so the fallback does not wander. */
export function chooseEnquiryOwner(activeSalesHeadIds: string[]): string | null {
  return [...new Set(activeSalesHeadIds)].sort()[0] ?? null;
}

export function chooseOwner(a: AssignInput): Assignment | null {
  const members = [...new Set(a.memberIds)].sort();
  const paused = new Set(a.pausedIds);
  const eligible = members.filter((id) => !paused.has(id));
  if (a.fixedOwnerId && eligible.includes(a.fixedOwnerId)) return { ownerId: a.fixedOwnerId, reason: "fixed", nextPointer: null };
  if (eligible.length) {
    const next = eligible.find((id) => a.pointer !== null && id > a.pointer) ?? eligible[0];
    return { ownerId: next, reason: "round_robin", nextPointer: next };
  }
  const head = chooseEnquiryOwner(a.headIds);
  return head ? { ownerId: head, reason: "head_fallback", nextPointer: null } : null;
}

/** Settings are plain text in AppSetting. A damaged value reads as "not set": the rotation still works, it never throws on the public form. */
export function parsePaused(value: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64) : [];
  } catch { return []; }
}
export const serializePaused = (ids: string[]) => JSON.stringify([...new Set(ids)].sort());

export type RulesForm = { pausedIds: string[]; fixedOwnerId: string | null };
export type RulesCheck = { ok: true; value: RulesForm } | { ok: false; error: string };

/**
 * Validates the Sales head's form against the people the server found (never the posted IDs alone). Everyone must be an active Sales member.
 * Pausing every member is allowed (enquiries then go to the head), but a fixed owner must be a member who is not paused.
 */
export function checkRulesForm(posted: { pausedIds: string[]; fixedOwnerId: string }, memberIds: string[]): RulesCheck {
  const known = new Set(memberIds);
  const paused = [...new Set(posted.pausedIds)];
  if (paused.some((id) => !known.has(id))) return { ok: false, error: "Someone on the list is no longer an active member of Sales & Marketing. Reload the page and try again." };
  const fixed = posted.fixedOwnerId.trim();
  if (fixed) {
    if (!known.has(fixed)) return { ok: false, error: "The fixed owner must be an active member of Sales & Marketing." };
    if (paused.includes(fixed)) return { ok: false, error: "A paused person cannot also be the fixed owner. Un-pause them or choose no fixed owner." };
  }
  return { ok: true, value: { pausedIds: paused, fixedOwnerId: fixed || null } };
}
