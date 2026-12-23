import type { Prisma } from "@prisma/client";
import { canPublishCompanyWide, headDepartmentIds, type HubViewer } from "./hub";
import { canAccessProject, canManageProject, visibleProjectWhere, type ProjectLike } from "./projects";

/**
 * Decision register: what was decided, by whom, when and why. Pure: no database, no session.
 *
 *  - A decision belongs to the company, one department or one project, and is read by exactly those people.
 *  - It is recorded by whoever already decides there: who may publish company-wide, the department's head, or who manages the project.
 *  - It is never edited or deleted. A changed decision is a new one that replaces it, so nobody can rewrite what was agreed.
 */
export const DECISION_SCOPES = ["COMPANY", "DEPARTMENT", "PROJECT"] as const;
export type DecisionScope = (typeof DECISION_SCOPES)[number];
export const MAX_DECISION_TITLE = 160;
export const MAX_DECISION_TEXT = 4000;

/** Where a decision belongs, with the project loaded when it is one. */
export type DecisionPlace =
  | { scope: "COMPANY" }
  | { scope: "DEPARTMENT"; departmentId: string }
  | { scope: "PROJECT"; project: ProjectLike & { id: string } };

export function canDecideFor(u: HubViewer, p: DecisionPlace): boolean {
  if (p.scope === "COMPANY") return canPublishCompanyWide(u);
  if (p.scope === "DEPARTMENT") return headDepartmentIds(u).includes(p.departmentId);
  return canManageProject(u, p.project);
}

export function mayReadDecision(u: HubViewer, p: DecisionPlace): boolean {
  if (p.scope === "COMPANY") return true;
  if (p.scope === "DEPARTMENT") return u.memberships.some((m) => m.departmentId === p.departmentId);
  return canAccessProject(u, p.project);
}

/** The same rule as `mayReadDecision`, as a filter. */
export function visibleDecisionWhere(u: HubViewer): Prisma.DecisionWhereInput {
  return { OR: [
    { scope: "COMPANY" },
    { scope: "DEPARTMENT", departmentId: { in: u.memberships.map((m) => m.departmentId) } },
    { scope: "PROJECT", project: visibleProjectWhere(u) },
  ] };
}

export const decisionPlaceLabel = (d: { scope: string; department?: { name: string } | null; project?: { name: string } | null }) =>
  d.scope === "COMPANY" ? "Whole company" : d.department?.name ?? d.project?.name ?? "—";
