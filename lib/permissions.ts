import { isSalesHead, isSalesMember, canCreateLead } from "./leads";
import { isDocHrHead } from "./documents";
import { isHrHead } from "./leave";
import { canManageHolidays } from "./holidays";
import { canManageCases } from "./checklists";
import { canAuthor, canPublishCompanyWide } from "./hub";
import { isFinanceHead } from "./expenses";
import { canManageRecords, canViewRecords } from "./finance-records";
import { canManageTemplate } from "./doc-template";
import { canManageVendors, canViewVendors } from "./vendors";
import { canManageRenewals, canViewRenewals } from "./renewals";
import { canManageAssets, canViewAssets, isTechHead, isTechMember } from "./assets";
import { canReportIncident, canViewIncidents } from "./incidents";
import { canCreateRelease, canViewReleases } from "./releases";
import { canViewPipelineSummary } from "./pipeline";
import { canSeeInactive } from "./employees";
import { canManageSalary } from "./salary";
import { canViewTeamPresence } from "./presence";
import { canManageEquipment } from "./equipment";

/**
 * V2 3.4 Role-Based Access Control, slice 1: ONE READABLE CATALOGUE of who may do what. Pure: no DB, no session.
 *
 * Every page, action and sidebar item in app/ and lib/shell.tsx now asks this catalogue (`can(user, "key")`). Each `check` below calls the same
 * predicate the module already had, so behaviour is unchanged and the two cannot diverge (tests/permissions.test.ts pins that, rejects an unknown
 * key, and fails if app/ calls a role-level predicate directly). It exists so that an administrator can
 * see the whole access model in one place and ask "what can this person do?", which was impossible while about 70 checks lived in
 * about 20 modules.
 *
 * UNCONFIRMED by stakeholders: the standard roles in PHASES 3.4 are DERIVED (see `standardRoles`), not stored. There is no editable
 * role table, no per-person override and no "Super Admin". Making permissions configurable means moving enforcement onto this
 * catalogue, module by module, behind the tests; that is later slices.
 *
 * A role name is never the whole check (ARCHITECTURE 6): the Administrator role alone grants administration only, never private
 * HR, finance or technology records (RULES 2.7). Two exceptions are deliberate and existing: it may publish company-wide
 * announcements and see deactivated people.
 */

export type PermViewer = {
  systemRole: string;
  id?: string;
  memberships: { departmentId: string; type: string; department?: { slug: string } | null }[];
};
type V = PermViewer & { id: string };

export type Scope = "company" | "department" | "record";
export const SCOPE_LABEL: Record<Scope, string> = {
  company: "Whole company",
  department: "A department",
  record: "Depends on the record",
};

export type Area = "admin" | "people" | "sales" | "hr" | "content" | "finance" | "operations" | "technology" | "work";
export const AREA_LABEL: Record<Area, string> = {
  admin: "Administration",
  people: "People",
  sales: "Sales",
  hr: "Human Resources",
  content: "Company hub",
  finance: "Finance",
  operations: "Operations",
  technology: "Technology",
  work: "Everyday work",
};
export const AREAS = Object.keys(AREA_LABEL) as Area[];

export type Permission = {
  /** `area.thing.verb`, lower case, stable: other code and audit notes may name it. */
  key: string;
  area: Area;
  label: string;
  scope: Scope;
  /** Plain-language rule, in the words an administrator would use. */
  who: string;
  /** Same predicate the application uses. `null` means the answer depends on a record (owner, assignee, membership...) so no role-level yes/no exists. */
  check: ((u: V) => boolean) | null;
};

const isAdmin = (u: V) => u.systemRole === "ADMIN";
const heads = (u: V) => u.memberships.some((m) => m.type === "HEAD");

const P = (key: string, area: Area, label: string, scope: Scope, who: string, check: Permission["check"]): Permission => ({ key, area, label, scope, who, check });

export const PERMISSIONS: readonly Permission[] = [
  // ---- Administration (Administrator role only) ----
  P("admin.users.manage", "admin", "Create, deactivate and edit people and their departments", "company", "Administrator role", isAdmin),
  P("admin.audit.read", "admin", "Read the audit log", "company", "Administrator role", isAdmin),
  P("admin.backups.read", "admin", "See backup status", "company", "Administrator role", isAdmin),
  P("admin.email.manage", "admin", "Manage email notification settings", "company", "Administrator role", isAdmin),
  P("admin.project_roles.manage", "admin", "Manage project role names", "company", "Administrator role", isAdmin),
  P("admin.access.read", "admin", "See this access catalogue", "company", "Administrator role", isAdmin),
  P("admin.apps.manage", "admin", "Add, edit and delete entries on the Applications page (everyone can see it)", "company", "Administrator role", isAdmin),
  P("admin.status.manage", "admin", "Set the Uptime Kuma status page address (everyone can see the page)", "company", "Administrator role", isAdmin),

  // ---- People ----
  P("people.equipment.manage", "people", "Keep the equipment register and hand equipment to people (everyone sees what they hold)", "company", "Administrator role or the head of Operations", canManageEquipment),
  P("people.inactive.read", "people", "List and open deactivated people", "company", "Administrator role or the head of Human Resources", canSeeInactive),

  P("people.presence.read", "people", "See when people were last online, their last sign-in and their active and away time (whole company for the heads of Human Resources and Management, otherwise your own department)", "department", "Any department head. Everyone sees their own record", canViewTeamPresence),

  // ---- Sales ----
  P("sales.leads.create", "sales", "Create leads", "department", "Any member of Sales & Marketing", canCreateLead),
  P("sales.leads.read", "sales", "Open leads", "record", "Sales members: leads they own or created. The Sales head: all leads", isSalesMember),
  P("sales.leads.read_all", "sales", "See every lead", "department", "The head of Sales & Marketing", isSalesHead),
  P("sales.pipeline.read", "sales", "See the pipeline summary", "company", "The head of Sales & Marketing or of Management", canViewPipelineSummary),
  P("sales.intake.manage", "sales", "Choose who receives new website enquiries: pause a person or fix an owner", "department", "The head of Sales & Marketing", isSalesHead),
  P("sales.sla.manage", "sales", "Set how many days a deal may sit without activity before it is stalled", "department", "The head of Sales & Marketing", isSalesHead),

  // ---- Human Resources ----
  P("hr.documents.read_all", "hr", "Open every employee document, including private ones", "company", "The head of Human Resources", isDocHrHead),
  P("hr.documents.manage", "hr", "Add and remove employee documents (never your own)", "company", "The head of Human Resources", isDocHrHead),
  P("hr.leave.read_all", "hr", "See every leave request", "company", "The head of Human Resources", isHrHead),
  P("hr.reviews.manage", "hr", "Run performance review cycles and read every review (never their own before it is shared)", "company", "The head of Human Resources", isHrHead),
  P("hr.leave_types.manage", "hr", "Define leave types, yearly quotas and how leave days are counted", "company", "An Administrator or the head of Human Resources", (u) => isAdmin(u) || isHrHead(u)),
  P("hr.leave_balances.manage", "hr", "See everyone's leave balance and adjust it with a reason (never your own)", "company", "The head of Human Resources", isHrHead),
  P("hr.salary.manage", "hr", "Maintain salary records and structure, and prepare, publish and mark payslips paid (never your own)", "company", "The head of Human Resources", canManageSalary),
  P("hr.holidays.manage", "hr", "Manage the holiday calendar", "company", "The head of Human Resources", canManageHolidays),
  P("hr.checklists.manage", "hr", "Run onboarding and offboarding checklists", "company", "The head of Human Resources", canManageCases),

  // ---- Company hub ----
  P("content.author", "content", "Write drafts in the company hub", "department", "Administrator role, the head of Management, or any department head", canAuthor),
  P("content.polls.manage", "content", "Create company polls and close them early", "company", "Administrator role, the head of Management, or any department head", canAuthor),
  P("content.publish_company", "content", "Publish to the whole company", "company", "Administrator role or the head of Management", canPublishCompanyWide),

  // ---- Finance ----
  P("finance.expenses.read_all", "finance", "See every expense and mark it paid", "company", "The head of Finance & Administration", isFinanceHead),
  P("finance.records.read", "finance", "Read vendor invoices, quotations, sales invoices, quotations and clients", "company", "The head of Finance & Administration, or of Operations", canViewRecords),
  P("finance.records.manage", "finance", "Create and change invoices, quotations and clients", "company", "The head of Finance & Administration", canManageRecords),
  P("finance.templates.manage", "finance", "Change the invoice and quotation template", "company", "The head of Finance & Administration", canManageTemplate),

  // ---- Operations ----
  P("operations.vendors.read", "operations", "Read the vendor register", "company", "The head of Operations or of Finance & Administration", canViewVendors),
  P("operations.vendors.manage", "operations", "Add and change vendors", "company", "The head of Operations", canManageVendors),
  P("operations.renewals.read", "operations", "Read renewals", "company", "The head of Operations or of Finance & Administration", canViewRenewals),
  P("operations.renewals.manage", "operations", "Add and change renewals", "company", "The head of Operations", canManageRenewals),

  // ---- Technology ----
  P("tech.assets.read", "technology", "Read the technical asset inventory", "department", "Any member of Technology", canViewAssets),
  P("tech.assets.manage", "technology", "Add and change technical assets", "department", "The head of Technology", canManageAssets),
  P("tech.incidents.read", "technology", "Read incidents", "department", "Any member of Technology", canViewIncidents),
  P("tech.incidents.report", "technology", "Report an incident", "department", "Any member of Technology", canReportIncident),
  P("tech.incidents.delete", "technology", "Delete an incident and its history (for false alarms and tests)", "department", "The head of Technology", isTechHead),
  P("tech.incidents.assign", "technology", "Assign and reopen incidents", "department", "The head of Technology", isTechHead),
  P("tech.releases.read", "technology", "Read release records", "department", "Any member of Technology", canViewReleases),
  P("tech.releases.create", "technology", "Create release records", "department", "Any member of Technology", canCreateRelease),
  P("tech.team.head", "technology", "Leads Technology", "department", "The head of Technology", isTechHead),
  P("tech.sla.manage", "technology", "Set the handover acknowledgement time and how long a project may go without an update", "department", "The head of Technology", isTechHead),
  P("tech.team.member", "technology", "Belongs to Technology", "department", "Any member of Technology", isTechMember),

  // ---- Everyday work: decided per record, so no role-level answer ----
  P("work.tasks.read", "work", "Open a task", "record", "The creator, the assignee, or the head of the task's department", null),
  P("work.handovers.read", "work", "Open a handover", "record", "The sender, the named receiver, or the head of either department", null),
  P("work.projects.read", "work", "Open a project", "record", "The owner, the creator, a project member, or the head of its department", null),
  P("work.projects.manage", "work", "Change a project", "record", "The project owner or the head of its department", null),
  P("work.tasks.assign", "work", "Assign work to a person", "record", "Inside a department you belong to, to people of that department (an administrator: any department). A department head sub-assigns to their team", null),
  P("admin.pulse.manage", "admin", "Publish, schedule and archive Company Pulse updates and choose its contributors", "company", "Administrator role", isAdmin),
  P("work.pulse.contribute", "work", "Draft Company Pulse updates", "record", "The Administrator, or a person the Administrator named as contributor (drafts only; they cannot publish)", null),
  P("work.quotations.draft", "work", "Draft a quotation for a deal", "record", "The deal's owner or the Sales head, while the deal is qualified or in proposal. They can also open and print it and edit it while it is a draft. The head of Finance & Administration still sends, accepts and converts it", null),
  P("work.payslips.read", "work", "Open a salary record or payslip", "record", "The person it is about (published payslips only), or the head of Human Resources", null),
  P("work.leave.review", "work", "Approve a leave request", "record", "The head of the requester's approving department (never the requester)", null),
  P("work.expenses.approve", "work", "Approve an expense", "record", "The head of the approving department (never the submitter)", null),
  P("work.service.handle", "work", "Handle a service request", "record", "The handling department's head, or the person it is assigned to", null),
] as const;

const byKey = new Map(PERMISSIONS.map((p) => [p.key, p]));
export const permissionByKey = (key: string): Permission | undefined => byKey.get(key);

/** What one person can do at role level. Record-level permissions have no entry here: they are decided on the record. */
export function grantedKeys(u: V): string[] {
  return PERMISSIONS.filter((p) => p.check !== null && p.check(u)).map((p) => p.key);
}
export function can(u: V, key: string): boolean {
  const p = byKey.get(key);
  return !!p && p.check !== null && p.check(u);
}

/** PHASES 3.4 "suggested roles", DERIVED from the existing system role and department heads. Nothing here is stored or editable. */
export type StandardRole = "Administrator" | "HR" | "Finance" | "Project Manager" | "Employee";
export const STANDARD_ROLE_HELP: Record<StandardRole, string> = {
  Administrator: "System role ADMIN. Manages people, applications, email and reads logs. Sees no private HR, finance or technology records.",
  HR: "Head of Human Resources.",
  Finance: "Head of Finance & Administration.",
  "Project Manager": "Head of any department, or the owner of a project (owners are decided per project).",
  Employee: "Every active person.",
};
export function standardRoles(u: V): StandardRole[] {
  const out: StandardRole[] = [];
  if (isAdmin(u)) out.push("Administrator");
  if (isDocHrHead(u)) out.push("HR");
  if (isFinanceHead(u)) out.push("Finance");
  if (heads(u)) out.push("Project Manager");
  out.push("Employee");
  return out;
}
/** Not a role anyone can hold today; shown so the gap against PHASES 3.4 is visible rather than hidden. */
export const MISSING_ROLES = ["Super Admin"] as const;

export type AreaGroup = { area: Area; label: string; items: Permission[] };
export function groupedByArea(): AreaGroup[] {
  return AREAS.map((area) => ({ area, label: AREA_LABEL[area], items: PERMISSIONS.filter((p) => p.area === area) })).filter((g) => g.items.length > 0);
}
