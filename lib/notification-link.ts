/**
 * Where a notification points, and what kind of thing it is. Pure: shared by the in-app
 * notifications page and the email templates so both always link to the same place.
 * Order matters only if a row carried two references; none does today.
 */
export type NotificationRefs = {
  handoverId?: string | null; contentId?: string | null; leadId?: string | null; projectId?: string | null;
  leaveId?: string | null; caseId?: string | null; expenseId?: string | null; purchaseId?: string | null;
  serviceId?: string | null; taskId?: string | null; incidentId?: string | null;
  documentId?: string | null; releaseId?: string | null; githubRepoId?: string | null;
};

export type NotificationKind = "handover" | "hub" | "lead" | "project" | "leave" | "checklist" | "expense" | "purchase" | "service" | "task" | "incident" | "document" | "release" | "repository" | "general";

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
  { key: "githubRepoId", kind: "repository", base: "/repositories", label: "Repository release" },
];

function hit(n: NotificationRefs) {
  return TABLE.find((t) => !!n[t.key]);
}

/** In-app path of the item, or null for a notification with no target. Ids are encoded defensively. */
export function notificationPath(n: NotificationRefs): string | null {
  const t = hit(n);
  return t ? `${t.base}/${encodeURIComponent(String(n[t.key]))}` : null;
}

export function notificationKind(n: NotificationRefs): { kind: NotificationKind; label: string } {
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
