import { db } from "./db";
import { OPEN_STAGES } from "./lead-stages";
import { OPEN_PROJECT_STATUSES } from "./projects";
import { OPEN_STATUSES, parseDueDate, todayStr } from "./tasks";

/**
 * The company overview's figures. The caller must have checked `companyAreas` (lib/company-access.ts) first.
 * Work is numbers only: a task's title can hold something private, and tasks have no "confidential" mark to filter on.
 * Never add salaries, HR records, expenses, invoices, notes, reasons or contact details here.
 */
export async function loadWork() {
  const today = parseDueDate(todayStr())!, open = { status: { in: [...OPEN_STATUSES] } };
  const [departments, all, overdue, blocked] = await Promise.all([
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.task.groupBy({ by: ["departmentId"], where: open, _count: { _all: true } }),
    db.task.groupBy({ by: ["departmentId"], where: { ...open, dueAt: { lt: today } }, _count: { _all: true } }),
    db.task.groupBy({ by: ["departmentId"], where: { status: "BLOCKED" }, _count: { _all: true } }),
  ]);
  const n = (rows: { departmentId: string | null; _count: { _all: number } }[], id: string | null) => rows.find((r) => r.departmentId === id)?._count._all ?? 0;
  return [...departments, { id: null, name: "No department" }].map((d) => ({ name: d.name, open: n(all, d.id), overdue: n(overdue, d.id), blocked: n(blocked, d.id) })).filter((r) => r.open > 0);
}

export const PROJECTS_SHOWN = 100;
export function loadProjects() {
  return db.project.findMany({
    where: { status: { in: OPEN_PROJECT_STATUSES } }, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { name: "asc" }], take: PROJECTS_SHOWN,
    select: { id: true, name: true, status: true, health: true, dueAt: true, department: { select: { name: true } }, owner: { select: { displayName: true } }, milestones: { select: { status: true } } },
  });
}

export const DEALS_SHOWN = 100;
/** `details`: client names and values, for founders. Without it only the number of open deals per stage is read. */
export async function loadDeals(details: boolean) {
  const where = { stage: { in: OPEN_STAGES } };
  const [stages, totals, rows] = await Promise.all([
    db.lead.groupBy({ by: ["stage"], where, _count: { _all: true } }),
    details ? db.lead.groupBy({ by: ["valueCurrency"], where: { ...where, valueMinor: { not: null } }, _sum: { valueMinor: true } }) : [],
    details ? db.lead.findMany({ where, orderBy: [{ expectedCloseOn: { sort: "asc", nulls: "last" } }, { lastActivityAt: "desc" }], take: DEALS_SHOWN, select: { id: true, organizationName: true, stage: true, valueMinor: true, valueCurrency: true, expectedCloseOn: true, owner: { select: { displayName: true } } } }) : [],
  ]);
  return { stages: OPEN_STAGES.map((stage) => ({ stage, count: stages.find((s) => s.stage === stage)?._count._all ?? 0 })), totals: totals.map((t) => ({ currency: t.valueCurrency, minor: t._sum.valueMinor })), rows };
}
