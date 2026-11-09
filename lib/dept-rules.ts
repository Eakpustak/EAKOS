/**
 * The ONE place that turns "department slug + head/member" into a yes/no (V2 3.4 RBAC slice 2). Pure: imports nothing, so any module
 * (and lib/permissions.ts) can use it without an import cycle. Slugs are the seeded departments' slugs (scripts/bootstrap.mjs).
 * A membership whose department was not loaded never matches (fails closed).
 */
export const DEPT = {
  MANAGEMENT: "management",
  TECHNOLOGY: "technology",
  HR: "human-resources",
  SALES: "sales-and-marketing",
  OPERATIONS: "operations",
  FINANCE: "finance-and-administration",
} as const;

export type DeptViewer = { memberships: { type: string; department?: { slug: string } | null }[] };

export const isMemberOf = (u: DeptViewer, slug: string): boolean => u.memberships.some((m) => m.department?.slug === slug);
export const isHeadOf = (u: DeptViewer, slug: string): boolean => u.memberships.some((m) => m.type === "HEAD" && m.department?.slug === slug);
