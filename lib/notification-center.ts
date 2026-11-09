import type { Prisma } from "@prisma/client";
import { NOTIFICATION_KINDS, REF_COLUMNS, kindColumn } from "./notification-link";
import { untilLabel } from "./holidays";

/**
 * Notification center (PHASES V2 3.2), in-app only. Pure: URL parameters and rows in, filters and reminders out.
 *
 * Stored notifications (assignments, handovers, approvals, incident updates...) are rows created by the action that caused them.
 * Date-driven items (upcoming holidays, invoice due dates) have no action to hang a row on and the app has no scheduler, so they are
 * COMPUTED when the page is read ("Coming up"). They are never stored, never emailed, never counted in the unread badge, and have no
 * read state; they disappear when the date passes or the invoice is paid.
 *
 * UNCONFIRMED: horizon 14 days for holidays, 7 days for invoices (and anything already overdue); invoice reminders only for people
 * who may open sales invoices (finance gate). Document-upload and release notifications are stored rows (lib/new-item-notifications.ts);
 * service outages notify through the incident the outage opens (lib/monitoring-ingest.ts).
 */

export const PAGE_SIZE = 25;
export const HOLIDAY_HORIZON_DAYS = 14;
export const INVOICE_HORIZON_DAYS = 7;

export type NotificationFilters = { view: "all" | "unread"; kind: string; page: number };

/** Untrusted query parameters; anything unknown is dropped rather than trusted. */
export function parseNotificationFilters(raw: { view?: string; kind?: string; page?: string }): NotificationFilters {
  const kind = NOTIFICATION_KINDS.some((k) => k.kind === raw.kind) ? raw.kind! : "";
  const n = Number.parseInt(raw.page ?? "1", 10);
  return { view: raw.view === "unread" ? "unread" : "all", kind, page: Number.isFinite(n) ? Math.max(1, Math.min(1000, n)) : 1 };
}

/** The person's own notifications, optionally unread-only and of one kind. `userId` is ALWAYS the first condition. */
export function notificationWhere(userId: string, f: Pick<NotificationFilters, "view" | "kind">): Prisma.NotificationWhereInput {
  const and: Prisma.NotificationWhereInput[] = [{ userId }];
  if (f.view === "unread") and.push({ readAt: null });
  if (f.kind === "general") and.push({ AND: REF_COLUMNS.map((c) => ({ [c]: null })) });
  else if (f.kind) {
    const col = kindColumn(f.kind);
    // An unknown kind matches nothing rather than everything.
    and.push(col ? { [col]: { not: null } } : { id: { in: [] } });
  }
  return { AND: and };
}

export type Reminder = { key: string; kind: "holiday" | "invoice"; title: string; detail: string; href: string; date: string; overdue: boolean };

export function holidayReminders(occ: { date: string; name: string }[], today: string, days = HOLIDAY_HORIZON_DAYS): Reminder[] {
  const end = addDays(today, days);
  return occ.filter((o) => o.date >= today && o.date <= end)
    .map((o) => ({ key: `h-${o.date}`, kind: "holiday" as const, title: o.name, detail: `Holiday ${untilLabel(o.date, today)}`, href: "/holidays", date: o.date, overdue: false }));
}

export function invoiceReminders(rows: { id: string; number: string; dueDate: string; status: string; client: string }[], today: string, days = INVOICE_HORIZON_DAYS): Reminder[] {
  const end = addDays(today, days);
  return rows.filter((r) => (r.status === "SENT" || r.status === "PARTIALLY_PAID") && r.dueDate <= end)
    .map((r) => ({ key: `i-${r.id}`, kind: "invoice" as const, title: `${r.number} · ${r.client}`, detail: `Payment due ${untilLabel(r.dueDate, today)}`, href: `/sales-invoices/${encodeURIComponent(r.id)}`, date: r.dueDate, overdue: r.dueDate < today }));
}

/** Overdue first, then soonest. */
export function comingUp(...lists: Reminder[][]): Reminder[] {
  return lists.flat().sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
