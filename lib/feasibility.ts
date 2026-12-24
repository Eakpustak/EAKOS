import { DEPT, isHeadOf, type DeptViewer } from "./dept-rules";
import { canManageLead, QUOTING_STAGES, type LeadLike, type LeadViewer } from "./lead-stages";

/**
 * "Can we deliver this?" before a deal goes to delivery. Pure: no database, no session.
 *
 *  - Sales (whoever may change the deal) asks Operations, Engineering or both. The head of that department answers.
 *  - Every deal needs at least one yes before it is handed over (company decision, 2026-12-24). Winning a deal says nothing about feasibility.
 *  - Any other check that is unanswered or negative also stops the handover.
 *  - Whoever asks never answers, even if they head that department. The database refuses it too.
 *  - Operations and Engineering cannot open deals. They see the text Sales wrote for them, and nothing else of the deal.
 */
export const FEASIBILITY_KINDS = ["OPERATIONS", "ENGINEERING"] as const;
export type FeasibilityKind = (typeof FEASIBILITY_KINDS)[number];
export const KIND_LABEL: Record<string, string> = { OPERATIONS: "Operations", ENGINEERING: "Engineering" };
export const KIND_SLUG: Record<FeasibilityKind, string> = { OPERATIONS: DEPT.OPERATIONS, ENGINEERING: DEPT.TECHNOLOGY };
export const FEASIBILITY_LABEL: Record<string, string> = { PENDING: "Waiting for an answer", FEASIBLE: "Feasible", NOT_FEASIBLE: "Not feasible", WITHDRAWN: "Withdrawn" };
export const FEASIBILITY_TEXT_MAX = 2000;
const ASKABLE_STAGES: string[] = [...QUOTING_STAGES, "WON"];

export const canAskFeasibility = (u: LeadViewer, l: LeadLike) => canManageLead(u, l) && ASKABLE_STAGES.includes(l.stage);
/** The checks this person answers. */
export const feasibilityKindsFor = (u: DeptViewer): FeasibilityKind[] => FEASIBILITY_KINDS.filter((k) => isHeadOf(u, KIND_SLUG[k]));
export const canAnswerFeasibility = (u: DeptViewer & { id: string }, c: { kind: string; requestedById: string }) =>
  c.requestedById !== u.id && (feasibilityKindsFor(u) as string[]).includes(c.kind);

type Row = { kind: string; status: string; createdAt: Date };
/** The newest check of each kind that was not withdrawn. */
export function currentChecks<T extends Row>(rows: T[]): T[] {
  const live = rows.filter((r) => r.status !== "WITHDRAWN").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return FEASIBILITY_KINDS.flatMap((k) => live.find((r) => r.kind === k) ?? []);
}

/** Why the deal cannot be handed over yet, or null. */
export function handoverStop(rows: Row[]): string | null {
  const now = currentChecks(rows);
  const no = now.find((c) => c.status === "NOT_FEASIBLE"), open = now.find((c) => c.status === "PENDING");
  if (no) return `${KIND_LABEL[no.kind]} said this is not feasible. Change the plan and ask again before handing it over.`;
  if (open) return `${KIND_LABEL[open.kind]} has not answered the feasibility check yet.`;
  // Every current check is a yes here, so no checks at all is the only case left.
  return now.length ? null : "Nobody has confirmed that this can be delivered. Ask Operations or Engineering first.";
}
