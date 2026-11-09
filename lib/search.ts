import type { Prisma } from "@prisma/client";
import { canViewIncidents } from "./incidents";
import { canViewRecords } from "./finance-records";
import { isSalesMember, visibleLeadWhere } from "./leads";
import { searchWhere as leadTermWhere } from "./lead-search";
import { visibleProjectWhere } from "./projects";
import { visibleContentWhere } from "./hub";
import { documentReadWhere } from "./documents";

/**
 * Global search (PHASES V2 3.1). Pure: query text in, Prisma filters out, so the permission rules are unit tested.
 *
 * THE RULE: search never has its own idea of who may see what. Every group below reuses the exact visibility filter its own module
 * lists use (`visibleProjectWhere`, `visibleLeadWhere`, `visibleContentWhere`, `documentReadWhere`) or the same role gate
 * (`canViewIncidents`, `canViewRecords`), and ANDs it FIRST, so the typed words can only ever narrow what a person may already open.
 * A group the person may not use is not queried at all and is not listed, so its existence is not revealed either.
 *
 * UNCONFIRMED by stakeholders:
 *  - Search is substring, case-insensitive, over a few plain-text fields per record. No ranking, no typo tolerance, no full-text index.
 *    A query shorter than 2 characters is refused (it would match nearly everything).
 *  - Employees: active people only, name / designation / email, the same fields and audience as the Directory.
 *  - Employee documents: file name, note and the person's name, through the register's own read filter (private documents stay hidden).
 *  - Company hub: title and body of items the person may read, which includes Technical SOPs (a hub item of type POLICY).
 *  - Sales invoices and quotations: number or client name. Vendor invoices and quotes: reference or vendor name.
 *    All three need the finance gate (`canViewRecords`).
 *  - Incidents: title and description, Technology members only.
 *  - A result shows a title and a short label, never an amount, body text, note or contact detail.
 */

export const MIN_QUERY = 2;
export const MAX_QUERY = 60;
/** Results per group on the overview, and on a single-group page. */
export const PREVIEW_SIZE = 5;
export const GROUP_PAGE_SIZE = 25;

export type SearchViewer = {
  id: string;
  systemRole: string;
  memberships: { departmentId: string; type: string; department?: { slug: string } | null }[];
};

export type ParsedQuery = { q: string; state: "empty" | "too-short" | "ok" };

/** Untrusted text from the URL: whitespace collapsed, trimmed, capped. */
export function parseSearchQuery(raw: string | string[] | undefined): ParsedQuery {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const q = (first ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
  if (!q) return { q: "", state: "empty" };
  if ([...q].length < MIN_QUERY) return { q, state: "too-short" };
  return { q, state: "ok" };
}

export const SEARCH_GROUPS = ["people", "projects", "leads", "documents", "hub", "sales-invoices", "quotations", "vendor-records", "incidents"] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

export const GROUP_LABEL: Record<SearchGroup, string> = {
  people: "People",
  projects: "Projects",
  leads: "Leads",
  documents: "Employee documents",
  hub: "Company hub and SOPs",
  "sales-invoices": "Sales invoices",
  quotations: "Quotations",
  "vendor-records": "Vendor invoices and quotes",
  incidents: "Incidents",
};

export function isSearchGroup(v: string): v is SearchGroup {
  return (SEARCH_GROUPS as readonly string[]).includes(v);
}

/**
 * Role gate per group. People, projects, documents and the hub are open to every signed-in employee because their own filters
 * (below) already decide the rows. Leads need Sales; finance groups need the finance gate; incidents need Technology.
 */
export function allowedGroups(u: SearchViewer): SearchGroup[] {
  return SEARCH_GROUPS.filter((g) => {
    switch (g) {
      case "leads": return isSalesMember(u);
      case "sales-invoices": case "quotations": case "vendor-records": return canViewRecords(u);
      case "incidents": return canViewIncidents(u);
      default: return true;
    }
  });
}

const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });

// ---- Filters. Access first, typed words second. ----------------------------------------------------------------------

export function peopleWhere(q: string): Prisma.UserWhereInput {
  return { AND: [{ status: "ACTIVE" }, { OR: [{ displayName: ci(q) }, { designation: ci(q) }, { email: ci(q) }] }] };
}

export function projectsWhere(u: SearchViewer, q: string): Prisma.ProjectWhereInput {
  return { AND: [visibleProjectWhere(u), { OR: [{ name: ci(q) }, { description: ci(q) }] }] };
}

export function leadsWhere(u: SearchViewer, q: string): Prisma.LeadWhereInput {
  // `leadTermWhere` is the Leads page's own matcher (company, contact, email, phone digits), so both agree on what a term matches.
  return { AND: [visibleLeadWhere(u), leadTermWhere(q) ?? { id: { in: [] } }] };
}

export function documentsWhere(u: SearchViewer, q: string): Prisma.EmployeeDocumentWhereInput {
  return { AND: [documentReadWhere(u), { OR: [{ fileName: ci(q) }, { note: ci(q) }, { subject: { displayName: ci(q) } }] }] };
}

export function hubWhere(u: SearchViewer, q: string): Prisma.ContentItemWhereInput {
  return { AND: [visibleContentWhere(u), { OR: [{ title: ci(q) }, { body: ci(q) }] }] };
}

export function salesInvoicesWhere(q: string): Prisma.SalesInvoiceWhereInput {
  return { OR: [{ number: ci(q) }, { client: { name: ci(q) } }] };
}

export function quotationsWhere(q: string): Prisma.QuotationWhereInput {
  return { OR: [{ number: ci(q) }, { client: { name: ci(q) } }] };
}

export function vendorRecordsWhere(q: string): Prisma.FinanceRecordWhereInput {
  return { OR: [{ reference: ci(q) }, { vendor: { name: ci(q) } }] };
}

export function incidentsWhere(q: string): Prisma.IncidentWhereInput {
  return { OR: [{ title: ci(q) }, { description: ci(q) }] };
}

// ---- Result shape -----------------------------------------------------------------------------------------------------

export type SearchHit = { id: string; title: string; detail: string; href: string };

/** Detail-page address per group. IDs come from the database, but are encoded anyway. */
export function hitHref(group: SearchGroup, id: string): string {
  const base: Record<SearchGroup, string> = {
    people: "/directory", projects: "/projects", leads: "/leads", documents: "/documents", hub: "/hub",
    "sales-invoices": "/sales-invoices", quotations: "/quotations", "vendor-records": "/invoices", incidents: "/incidents",
  };
  return `${base[group]}/${encodeURIComponent(id)}`;
}

/** Address of one group's own page of results. */
export function groupHref(group: SearchGroup, q: string): string {
  return `/search?${new URLSearchParams({ q, in: group }).toString()}`;
}

/** Plural-aware "3 results". */
export function countLabel(n: number): string {
  return `${n} ${n === 1 ? "result" : "results"}`;
}

/** "IN_PROGRESS" -> "In progress". Unknown shapes pass through readable rather than throwing. */
export function humanize(v: string): string {
  const s = v.replace(/_/g, " ").toLowerCase().trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** " · "-joined detail line without empty parts. */
export function joinDetail(...parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => !!p && p.trim() !== "").join(" · ");
}
