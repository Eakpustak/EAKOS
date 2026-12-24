import type { Prisma } from "@prisma/client";
import { dayStartUtc } from "./lead-search";

/**
 * Audit log viewer (PHASES V2 3.3). Pure: URL parameters in, Prisma filter and display values out.
 *
 * UNCONFIRMED by stakeholders (PRD: "Audit Activity (authorized roles only)", ARCHITECTURE `audit.read`):
 *  - Only the ADMIN system role may open it. Audit rows hold actor, action, resource id and outcome, not record content, so this does not
 *    widen access to private records; the link on a row still goes through the destination page's own access check.
 *  - Metadata is shown as FIELD NAMES ONLY, never values. Some rows carry an email address (failed sign-in), a before/after pair or an
 *    error text; the viewer never prints them. Names nest one level (`before.designation`).
 *  - Read-only: no edit, delete or export. Opening the viewer is not itself audited. Rows are kept forever (no retention job).
 *  - Only what the code already records is shown. Project-membership changes and several
 *    invoice edits depend on the call sites that exist today; a gap here means a missing audit write, not a filter bug.
 */

export const PAGE_SIZE = 25;
export const OUTCOMES = ["success", "denied", "failed", "missing"] as const;

/** Action prefixes written today (the text before the first dot), with a plain label. */
export const CATEGORY_LABEL: Record<string, string> = {
  auth: "Sign-in", user: "People and access", task: "Tasks", handover: "Handovers", content: "Company hub", lead: "Leads", project: "Projects",
  project_role: "Project roles", leave: "Leave", pulse: "Company Pulse", holiday: "Holidays", meeting: "Meetings", google: "Google Calendar", discord: "Discord", case: "Checklists", document: "Employee documents", salary: "Salary and payslips", presence: "Activity monitoring", expense: "Expenses",
  purchase: "Purchases", service: "Service requests", vendor: "Vendors", record: "Vendor invoices and quotes", renewal: "Renewals",
  "sales-invoice": "Sales invoices", quotation: "Quotations", client: "Clients", sales: "Sales records", "doc-template": "Document templates",
  asset: "Technical assets", incident: "Incidents", monitor: "Monitors", monitoring: "Monitoring events", release: "Releases",
  attachment: "File attachments", review: "Performance reviews", equipment: "Equipment", poll: "Polls", decision: "Decisions", approval: "Requests for approval", export: "CSV exports", import: "Bulk imports", account: "Own account", email: "Email", app: "Applications", status: "Service status page", sla: "Time limits", enquiry: "Website enquiries",
};

export type AuditFilters = { category: string; outcome: string; actor: string; from: string; to: string; page: number };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function realDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function parseAuditFilters(raw: Partial<Record<"category" | "outcome" | "actor" | "from" | "to" | "page", string>>): AuditFilters {
  const category = Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, raw.category ?? "") ? raw.category! : "";
  let from = realDate(raw.from ?? "") ? raw.from! : "";
  let to = realDate(raw.to ?? "") ? raw.to! : "";
  if (from && to && from > to) [from, to] = [to, from];
  const n = Number.parseInt(raw.page ?? "1", 10);
  return {
    category,
    outcome: (OUTCOMES as readonly string[]).includes(raw.outcome ?? "") ? raw.outcome! : "",
    actor: (raw.actor ?? "").trim().slice(0, 64),
    from, to,
    page: Number.isFinite(n) ? Math.max(1, Math.min(5000, n)) : 1,
  };
}

export function auditWhere(f: AuditFilters, tz: string): Prisma.AuditEventWhereInput {
  const and: Prisma.AuditEventWhereInput[] = [];
  if (f.category) and.push({ action: { startsWith: `${f.category}.` } });
  if (f.outcome) and.push({ outcome: f.outcome });
  if (f.actor) and.push({ actorUserId: f.actor });
  if (f.from) and.push({ createdAt: { gte: dayStartUtc(f.from, tz) } });
  if (f.to) and.push({ createdAt: { lt: new Date(dayStartUtc(f.to, tz).getTime() + 86_400_000) } });
  return and.length ? { AND: and } : {};
}

export const isFiltered = (f: AuditFilters) => !!(f.category || f.outcome || f.actor || f.from || f.to);

export const categoryOf = (action: string) => action.split(".")[0] ?? action;

/** "lead.stage" -> "Lead · stage". Unknown prefixes stay readable. */
export function actionLabel(action: string): string {
  const [cat, ...rest] = action.split(".");
  const label = Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, cat) ? CATEGORY_LABEL[cat] : cat;
  return rest.length ? `${label} · ${rest.join(".").replace(/_/g, " ")}` : label;
}

export const OUTCOME_LABEL: Record<string, string> = { success: "Succeeded", denied: "Refused", failed: "Failed", missing: "Not found" };
export const outcomeLabel = (o: string) => (Object.prototype.hasOwnProperty.call(OUTCOME_LABEL, o) ? OUTCOME_LABEL[o] : o);

/**
 * Field names in a metadata value, never the values. Objects nest one level ("before.designation"); arrays and scalars at the top
 * are reported as the single name "(value)" only if non-null. At most 12 names, each at most 40 characters.
 */
export function metadataFields(meta: unknown): string[] {
  const out: string[] = [];
  const clip = (s: string) => s.slice(0, 40);
  if (meta === null || meta === undefined) return out;
  if (typeof meta !== "object" || Array.isArray(meta)) return ["(value)"];
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const inner = Object.keys(v as Record<string, unknown>);
      if (inner.length === 0) out.push(clip(k));
      for (const i of inner) out.push(clip(`${k}.${i}`));
    } else out.push(clip(k));
    if (out.length >= 12) break;
  }
  return out.slice(0, 12);
}

/** Detail page for a resource type, or null when none exists (the page applies its own access check). */
const ROUTES: Record<string, string> = {
  user: "/admin/users", task: "/tasks", handover: "/handovers", content: "/hub", lead: "/leads", project: "/projects", leave: "/leave",
  case: "/checklists", document: "/documents", payslip: "/salary/payslips", presence: "/presence/people", expense: "/expenses", purchase: "/purchases", service: "/service-requests", vendor: "/vendors",
  "finance-record": "/invoices", renewal: "/renewals", "sales-invoice": "/sales-invoices", quotation: "/quotations", "tech-asset": "/assets",
  incident: "/incidents", release: "/releases",
};
export function resourceHref(type: string, id: string | null): string | null {
  if (!id || !Object.prototype.hasOwnProperty.call(ROUTES, type)) return null;
  return `${ROUTES[type]}/${encodeURIComponent(id)}`;
}
export const ROUTE_TYPES = Object.keys(ROUTES);
