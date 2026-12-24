import { feasibilityKindsFor } from "./feasibility";
import { can } from "./permissions";
import type { NavIcon } from "./shell-client";

/**
 * V3 slice 3.3: the sidebar, grouped by journey (Deals, Delivery, Money, People) instead of by module. Pure: the shell passes the viewer,
 * whether they head a department, and the counts it already loads; this returns the groups to draw. Moving a link between groups
 * changes no right: every entry keeps the permission key it had, and a group with nothing in it for this viewer is dropped.
 *
 * Groups with a label collapse (lib/shell-client.tsx NavSection); the one holding the current page always opens, and Admin
 * starts closed (`collapsed`).
 *
 * `tests/nav.test.ts` pins that every link points at a page that exists, no link appears twice, and each restricted link is hidden from
 * a viewer without the right.
 */
export type NavEntry = { key: string; href: string; label: string; icon: NavIcon; count?: number; countLabel?: string };
export type NavGroup = { label: string | null; items: NavEntry[]; collapsed?: boolean };
export type NavCounts = {
  unread: number; awaitingHandovers: number; openCaseItems: number; assignedService: number;
  renewalsAttention: number; openIncidents: number; pulseReview: number; ownDocs: number; ownSalary: number; meetingsNeedOutcome: number;
  /** Items waiting in the viewer's decision queues (UI/UX Phase 6, B3). Undefined for someone who decides nothing: then there is no Approvals link. */
  decisions?: number;
  /** Holds live access to the company overview (lib/company-access.ts). */
  companyOverview?: boolean;
};
type Viewer = Parameters<typeof can>[0] & { systemRole: string };

/** What this person may start from the "Create" menu and the command palette. Each restricted entry uses the rule of the page it opens. */
export function createActions(u: Viewer): { label: string; href: string }[] {
  return [
    { label: "New task", href: "/tasks/new" },
    ...(can(u, "sales.leads.create") ? [{ label: "New lead", href: "/leads/new" }] : []),
    ...(u.memberships.length > 0 || u.systemRole === "ADMIN" ? [{ label: "New project", href: "/projects/new" }] : []),
    { label: "Schedule a meeting", href: "/meetings/new" },
    { label: "New service request", href: "/service-requests/new" },
    { label: "Request leave", href: "/leave/new" },
    { label: "Submit an expense", href: "/expenses/new" },
    { label: "Request a purchase", href: "/purchases/new" },
  ];
}

export function navGroups(u: Viewer, isHead: boolean, n: NavCounts): NavGroup[] {
  const e = (key: string, href: string, label: string, icon: NavIcon, extra: Pick<NavEntry, "count" | "countLabel"> = {}): NavEntry => ({ key, href, label, icon, ...extra });
  const when = (ok: boolean, entry: NavEntry): NavEntry[] => (ok ? [entry] : []);
  const finance = can(u, "finance.records.read");
  const tech = can(u, "tech.assets.read");

  const groups: NavGroup[] = [
    {
      label: null,
      items: [
        e("home", "/", "My work", "work"),
        e("search", "/search", "Search", "search"),
        e("tasks", "/tasks", "Tasks", "tasks"),
        e("calendar", "/calendar", "Calendar", "calendar"),
        e("timesheet", "/timesheets", "Timesheet", "timesheet"),
        e("updates", "/updates", "Work updates", "updates"),
        ...when(n.decisions !== undefined, e("approvals", "/approvals", "Approvals", "approvals", { count: n.decisions, countLabel: "waiting for your decision" })),
        e("requests", "/requests", "Requests", "requests"),
        e("meetings", "/meetings", "Meetings", "meetings", { count: n.meetingsNeedOutcome, countLabel: "need an outcome" }),
        ...when(isHead, e("department", "/department", "My department", "department")),
      ],
    },
    {
      label: "Deals",
      items: [
        ...when(can(u, "sales.leads.read"), e("leads", "/leads", "Leads", "leads")),
        ...when(can(u, "sales.pipeline.read"), e("pipeline", "/pipeline", "Pipeline summary", "pipeline")),
        ...when(finance, e("quotations", "/quotations", "Sales quotations", "quotations")),
        ...when(finance, e("clients", "/clients", "Clients", "clients")),
      ],
    },
    {
      label: "Delivery",
      items: [
        e("handovers", "/handovers", "Handovers", "handovers", { count: n.awaitingHandovers, countLabel: "awaiting your response" }),
        e("projects", "/projects", "Projects", "projects"),
        ...when(feasibilityKindsFor(u).length > 0, e("feasibility", "/feasibility", "Feasibility checks", "feasibility")),
        e("service", "/service-requests", "Service requests", "service", { count: n.assignedService, countLabel: "assigned to you" }),
        ...when(tech, e("assets", "/assets", "Technical assets", "assets")),
        ...when(tech, e("incidents", "/incidents", "Incidents", "incidents", { count: n.openIncidents, countLabel: "need your attention" })),
        ...when(tech, e("releases", "/releases", "Releases", "releases")),
      ],
    },
    {
      label: "Money",
      items: [
        ...when(finance, e("sales-invoices", "/sales-invoices", "Sales invoices", "invoices")),
        ...when(finance, e("invoices", "/invoices", "Invoices & quotes", "records")),
        e("expenses", "/expenses", "Expenses", "expenses"),
        e("purchases", "/purchases", "Purchases", "purchases"),
        ...when(can(u, "operations.vendors.read"), e("vendors", "/vendors", "Vendors", "vendors")),
        ...when(can(u, "operations.renewals.read"), e("renewals", "/renewals", "Renewals", "renewals", { count: n.renewalsAttention, countLabel: "due soon or overdue" })),
        ...when(can(u, "finance.records.manage"), e("doc-templates", "/document-templates", "Document templates", "templates")),
      ],
    },
    {
      label: "People",
      items: [
        e("leave", "/leave", "Leave", "leave"),
        e("holidays", "/holidays", "Holidays", "holidays"),
        e("directory", "/directory", "Directory", "people"),
        e("reviews", "/reviews", "Performance reviews", "reviews"),
        e("equipment", "/equipment", can(u, "people.equipment.manage") ? "Equipment" : "My equipment", "equipment"),
        // /presence sends anyone who leads no department straight to their own page, so one link serves both.
        e("presence", "/presence", can(u, "people.presence.read") ? "Team activity" : "My activity", "monitoring"),
        ...when(can(u, "hr.leave.read_all"), e("hr", "/hr", "HR overview", "hr")),
        ...when(can(u, "hr.documents.read_all") || n.ownDocs > 0, e("docs", "/documents", can(u, "hr.documents.read_all") ? "Employee documents" : "Documents", "documents")),
        ...when(can(u, "hr.salary.manage") || n.ownSalary > 0, e("salary", "/salary", can(u, "hr.salary.manage") ? "Salary & payslips" : "My salary", "salary")),
        ...when(can(u, "hr.checklists.manage") || n.openCaseItems > 0, e("checklists", "/checklists", "Checklists", "checklists", { count: n.openCaseItems, countLabel: "assigned to you" })),
      ],
    },
    {
      label: "Company",
      items: [
        ...when(!!n.companyOverview, e("overview", "/company", "Company overview", "overview")),
        e("pulse", "/pulse", "Company Pulse", "pulse", { count: n.pulseReview, countLabel: "waiting for review" }),
        e("hub", "/hub", "Company hub", "hub"),
        e("decisions", "/decisions", "Decisions", "decisions"),
        e("polls", "/polls", "Polls", "polls"),
        e("reports", "/reports", "Reports", "reports"),
        ...when(can(u, "admin.users.manage") || can(u, "finance.records.manage") || can(u, "hr.holidays.manage"), e("import", "/import", "Bulk import", "import")),
        ...when(can(u, "sales.sla.manage") || can(u, "tech.sla.manage"), e("sla", "/time-limits", "Time limits", "timelimits")),
        ...when(can(u, "sales.intake.manage"), e("intake", "/intake", "Enquiry assignment", "intake")),
        e("apps", "/apps", "Applications", "apps"),
        e("status", "/status", "Service status", "status"),
        // Notifications and Account settings are in the top bar (bell with the unread badge, and the avatar), so they are not repeated here.
      ],
    },
    {
      label: "Admin",
      collapsed: true,
      items: u.systemRole === "ADMIN" ? [
        e("people", "/admin/users", "Manage people", "admin"),
        e("roles", "/admin/project-roles", "Project roles", "roles"),
        e("email", "/admin/email", "Email", "email"),
        e("google", "/admin/google", "Google Calendar", "calendarsetup"),
        e("discord", "/admin/integrations/discord", "Discord", "discord"),
        e("access", "/admin/access", "Access", "access"),
        e("companyaccess", "/admin/company-access", "Founders and advisors", "companyaccess"),
        e("audit", "/admin/audit", "Audit log", "audit"),
        e("backups", "/admin/backups", "Backups", "backups"),
      ] : [],
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}
