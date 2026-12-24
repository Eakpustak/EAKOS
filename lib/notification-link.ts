/**
 * Where a notification points, and what kind of thing it is. Pure: shared by the in-app
 * notifications page and the email templates so both always link to the same place.
 * Order matters only if a row carried two references; none does today.
 */
export type NotificationRefs = {
  handoverId?: string | null; contentId?: string | null; leadId?: string | null; projectId?: string | null;
  leaveId?: string | null; caseId?: string | null; expenseId?: string | null; purchaseId?: string | null;
  serviceId?: string | null; taskId?: string | null; incidentId?: string | null;
  documentId?: string | null; releaseId?: string | null; meetingId?: string | null; payslipId?: string | null;
  salesInvoiceId?: string | null;
  /** Optional. A `deal.*` notification points at the deal page, not the lead page (see `notificationPath`). */
  type?: string | null;
};

export type NotificationKind = "handover" | "hub" | "lead" | "project" | "leave" | "checklist" | "expense" | "purchase" | "service" | "task" | "incident" | "document" | "release" | "meeting" | "payslip" | "sales-invoice" | "repository" | "general";

export const DEAL_TYPE_PREFIX = "deal.";

const TABLE: { key: keyof NotificationRefs; kind: NotificationKind; base: string; label: string }[] = [
  { key: "handoverId", kind: "handover", base: "/handovers", label: "Handover" },
  { key: "contentId", kind: "hub", base: "/hub", label: "Company hub" },
  { key: "leadId", kind: "lead", base: "/leads", label: "Lead" },
  { key: "projectId", kind: "project", base: "/projects", label: "Project" },
  { key: "leaveId", kind: "leave", base: "/leave", label: "Leave" },
  { key: "caseId", kind: "checklist", base: "/checklists", label: "Checklist" },
  { key: "expenseId", kind: "expense", base: "/expenses", label: "Expense" },
  { key: "purchaseId", kind: "purchase", base: "/purchases", label: "Purchase" },
  { key: "serviceId", kind: "service", base: "/service-requests", label: "Service request" },
  { key: "taskId", kind: "task", base: "/tasks", label: "Task" },
  { key: "incidentId", kind: "incident", base: "/incidents", label: "Incident" },
  { key: "documentId", kind: "document", base: "/documents", label: "Document" },
  { key: "releaseId", kind: "release", base: "/releases", label: "Release" },
  { key: "meetingId", kind: "meeting", base: "/meetings", label: "Meeting" },
  { key: "payslipId", kind: "payslip", base: "/salary/payslips", label: "Payslip" },
  { key: "salesInvoiceId", kind: "sales-invoice", base: "/sales-invoices", label: "Sales invoice" },
];

function hit(n: NotificationRefs) {
  return TABLE.find((t) => !!n[t.key]);
}

/** In-app path of the item, or null for a notification with no target. Ids are encoded defensively. */
export function notificationPath(n: NotificationRefs): string | null {
  // A `deal.*` notification (for example Finance told to raise an invoice) carries the deal's id in `leadId`, but its reader may not be
  // allowed to open the LEAD page. The deal page is the one place every person who can see the deal may open (docs/V3.md section 6).
  if (n.type?.startsWith(DEAL_TYPE_PREFIX) && n.leadId) return `/deals/${encodeURIComponent(String(n.leadId))}`;
  const t = hit(n);
  // These point at a list: the notification row has no column for them.
  if (!t && n.type === "approval.requested") return "/requests?view=decide";
  if (!t && n.type?.startsWith("approval.")) return "/requests";
  if (!t && n.type?.startsWith("feasibility.")) return "/feasibility";
  return t ? `${t.base}/${encodeURIComponent(String(n[t.key]))}` : null;
}

export function notificationKind(n: NotificationRefs): { kind: NotificationKind; label: string } {
  if (n.type?.startsWith(DEAL_TYPE_PREFIX) && n.leadId) return { kind: "lead", label: "Deal" };
  const t = hit(n);
  return t ? { kind: t.kind, label: t.label } : { kind: "general", label: "Notification" };
}

/** Kinds a person can filter by, in display order. "general" = a notification that points at nothing. */
export const NOTIFICATION_KINDS: { kind: NotificationKind; label: string }[] = [
  ...TABLE.map((t) => ({ kind: t.kind, label: t.label })),
  { kind: "general", label: "Other" },
];

/** The reference column that marks a kind, or null for "general". */
export function kindColumn(kind: string): keyof NotificationRefs | null {
  return TABLE.find((t) => t.kind === kind)?.key ?? null;
}

export const REF_COLUMNS: (keyof NotificationRefs)[] = TABLE.map((t) => t.key);
