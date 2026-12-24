import { dueStr } from "./tasks";

/**
 * Who may open the company overview (/company). Pure: no database, no session.
 *
 *  - Founders see work, projects and deals across the company; never salaries, HR files or restricted finance (company decision, 2026-12-24).
 *  - Advisors see only the areas they were given, always with an end date, and never a client's name or a deal's value.
 *  - It is read-only and opens this one page. No other rule looks at it: a founder still cannot open a task, project or deal they are not part of.
 *  - An administrator gives it, never to themselves. It is read from the database on every request, so ending it works at once.
 */
export const ACCESS_KINDS = ["FOUNDER", "ADVISOR"] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];
export const ACCESS_KIND_LABEL: Record<string, string> = { FOUNDER: "Founder", ADVISOR: "Advisor" };
export const COMPANY_AREAS = ["WORK", "PROJECTS", "DEALS"] as const;
export type CompanyArea = (typeof COMPANY_AREAS)[number];
export const AREA_LABEL: Record<CompanyArea, string> = { WORK: "Work", PROJECTS: "Projects", DEALS: "Deals" };
export const REASON_MAX = 300;

type Grant = { kind: string; areas: string[]; endsOn: Date | null; revokedAt: Date | null };
/** The last day counts. An advisor's grant without an end date is not valid, whatever the row says. */
export const accessIsLive = (g: Grant, today: string): boolean => !g.revokedAt && (g.endsOn ? dueStr(g.endsOn) >= today : g.kind === "FOUNDER");

export function companyAreas(g: Grant | null | undefined, today: string): CompanyArea[] {
  if (!g || !accessIsLive(g, today)) return [];
  return COMPANY_AREAS.filter((a) => g.areas.includes(a));
}
/** Client names and deal values: founders only. */
export const seesDealDetails = (g: Pick<Grant, "kind">): boolean => g.kind === "FOUNDER";
