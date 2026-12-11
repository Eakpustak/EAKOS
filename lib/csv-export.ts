import { db } from "./db";
import { can } from "./permissions";
import type { SessionUser } from "./tasks";
import { visibleTaskWhere } from "./tasks";
import { toCsv, type Cell } from "./csv";

/**
 * CSV exports. Each kind applies the SAME access rule as its list page: a person exports only what they could already see.
 * Capped at EXPORT_LIMIT rows (newest first). Free-text fields that may hold personal details (leave reasons, decision notes) are
 * left out on purpose.
 */
export const EXPORT_LIMIT = 5000;
export const EXPORT_KINDS = ["tasks", "leave", "expenses", "sales-invoices", "clients", "people"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export const isExportKind = (v: string): v is ExportKind => (EXPORT_KINDS as readonly string[]).includes(v);

const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : "");
const money = (minor: number) => (minor / 100).toFixed(2);

/** Which kinds this person may export, for the buttons on the reports page. */
export function exportableKinds(u: SessionUser): ExportKind[] {
  return EXPORT_KINDS.filter((k) => k === "tasks" || k === "leave" || k === "expenses" || (k === "people" ? can(u, "admin.users.manage") : can(u, "finance.records.read")));
}

/** CSV text, or null when this person may not export this kind. */
export async function buildExport(u: SessionUser, kind: ExportKind): Promise<{ csv: string; rows: number } | null> {
  let header: string[]; let rows: Cell[][];
  switch (kind) {
    case "tasks": {
      const t = await db.task.findMany({
        where: visibleTaskWhere(u), orderBy: { createdAt: "desc" }, take: EXPORT_LIMIT,
        select: { title: true, status: true, priority: true, dueAt: true, createdAt: true, completedAt: true, assignee: { select: { displayName: true } }, creator: { select: { displayName: true } }, department: { select: { name: true } }, project: { select: { name: true } } },
      });
      header = ["Title", "Status", "Priority", "Assignee", "Created by", "Department", "Project", "Due", "Created", "Completed"];
      rows = t.map((x) => [x.title, x.status, x.priority, x.assignee.displayName, x.creator.displayName, x.department?.name, x.project?.name, d(x.dueAt), d(x.createdAt), d(x.completedAt)]);
      break;
    }
    case "leave": {
      const all = can(u, "hr.leave.read_all");
      const l = await db.leaveRequest.findMany({
        where: all ? {} : { requesterId: u.id }, orderBy: { startDate: "desc" }, take: EXPORT_LIMIT,
        select: { leaveType: true, startDate: true, endDate: true, status: true, createdAt: true, decidedAt: true, requester: { select: { displayName: true } } },
      });
      header = ["Person", "Leave type", "From", "To", "Status", "Requested", "Decided"];
      rows = l.map((x) => [x.requester.displayName, x.leaveType, d(x.startDate), d(x.endDate), x.status, d(x.createdAt), d(x.decidedAt)]);
      break;
    }
    case "expenses": {
      const all = can(u, "finance.expenses.read_all");
      const e = await db.expense.findMany({
        where: all ? {} : { submittedById: u.id }, orderBy: { expenseDate: "desc" }, take: EXPORT_LIMIT,
        select: { expenseDate: true, category: true, description: true, amountMinor: true, currency: true, status: true, paidAt: true, submittedBy: { select: { displayName: true } } },
      });
      header = ["Date", "Person", "Category", "Description", "Amount", "Currency", "Status", "Paid on"];
      rows = e.map((x) => [d(x.expenseDate), x.submittedBy.displayName, x.category, x.description, money(x.amountMinor), x.currency, x.status, d(x.paidAt)]);
      break;
    }
    case "sales-invoices": {
      if (!can(u, "finance.records.read")) return null;
      const s = await db.salesInvoice.findMany({
        orderBy: { issueDate: "desc" }, take: EXPORT_LIMIT,
        select: { number: true, status: true, issueDate: true, dueDate: true, currency: true, subtotalMinor: true, discountMinor: true, taxMinor: true, totalMinor: true, paidMinor: true, buyerGstin: true, placeOfSupply: true, client: { select: { name: true } } },
      });
      header = ["Number", "Client", "Status", "Issued", "Due", "Currency", "Subtotal", "Discount", "Tax", "Total", "Paid", "Outstanding", "Client GSTIN", "Place of supply"];
      rows = s.map((x) => [x.number, x.client.name, x.status, d(x.issueDate), d(x.dueDate), x.currency, money(x.subtotalMinor), money(x.discountMinor), money(x.taxMinor), money(x.totalMinor), money(x.paidMinor),
        money(x.status === "CANCELLED" ? 0 : x.totalMinor - x.paidMinor), x.buyerGstin, x.placeOfSupply]);
      break;
    }
    case "clients": {
      if (!can(u, "finance.records.read")) return null;
      const c = await db.client.findMany({ orderBy: { name: "asc" }, take: EXPORT_LIMIT, select: { name: true, email: true, phone: true, address: true, taxId: true, stateCode: true, status: true } });
      header = ["Name", "Email", "Phone", "Address", "Tax number", "GST state", "Status"];
      rows = c.map((x) => [x.name, x.email, x.phone, x.address, x.taxId, x.stateCode, x.status]);
      break;
    }
    case "people": {
      if (!can(u, "admin.users.manage")) return null;
      const p = await db.user.findMany({
        orderBy: { displayName: "asc" }, take: EXPORT_LIMIT,
        select: { displayName: true, email: true, designation: true, status: true, createdAt: true, memberships: { select: { type: true, isPrimary: true, department: { select: { name: true } } } } },
      });
      header = ["Name", "Email", "Designation", "Departments", "Heads", "Status", "Added"];
      rows = p.map((x) => [x.displayName, x.email, x.designation, x.memberships.map((m) => m.department.name).join("; "), x.memberships.filter((m) => m.type === "HEAD").map((m) => m.department.name).join("; "), x.status, d(x.createdAt)]);
      break;
    }
  }
  return { csv: toCsv(header, rows), rows: rows.length };
}
