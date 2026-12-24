import { followUpState } from "./leads";
import { FOLLOW_UP_LABEL } from "./leads";
import { addDays } from "./notification-center";
import type { Queue } from "./dashboard";
import { isOpenTask } from "./tasks";

/**
 * V3 slice 3.1: "My Work", everything that is waiting on this person, as one sorted list. Pure: rows and a date string in, items out.
 * The server module (`my-work-server.ts`) reads the rows with the SAME access filters each module already uses and passes only
 * the viewer's own items here, so this file decides nothing about who may see what. Each item links to the record that holds the action.
 *
 * Model: `Reminder` in lib/notification-center.ts. Nothing here is stored; items vanish when the work is done.
 * Sort: overdue first, then due today, then everything else newest first. Ties break on key, so the order never flickers.
 */
export type WorkKind = "handover" | "followup" | "task" | "approval" | "quote" | "invoice" | "incident" | "blocker" | "meeting" | "read";
export type WorkItem = {
  key: string; kind: WorkKind; title: string; detail: string; href: string;
  /** Date-only (YYYY-MM-DD) when the item has a due date, else null. */
  dueAt: string | null;
  overdue: boolean;
  /** When the item arose or was last touched; orders the undated ones, newest first. */
  at: Date;
  /** UI/UX Phase 6, B4: set on "meeting ended, record the outcome" items so Home can offer the outcome buttons in the row. */
  meetingId?: string;
};

const day = (d: Date) => d.toISOString().slice(0, 10);
const enc = encodeURIComponent;

export function handoverItems(
  rows: { id: string; title: string; status: string; sentAt: Date; senderId: string; receiverId: string }[],
  userId: string, ackCutoff: Date,
): WorkItem[] {
  const out: WorkItem[] = [];
  for (const h of rows) {
    if (h.status === "PENDING" && h.receiverId === userId) {
      out.push({ key: `ho-${h.id}`, kind: "handover", title: h.title, detail: "Accept or question this delivery request", href: `/handovers/${enc(h.id)}`, dueAt: null, overdue: h.sentAt.getTime() < ackCutoff.getTime(), at: h.sentAt });
    } else if (h.status === "CLARIFICATION_REQUESTED" && h.senderId === userId) {
      out.push({ key: `ho-${h.id}`, kind: "handover", title: h.title, detail: "The delivery team asked a question. Answer it", href: `/handovers/${enc(h.id)}`, dueAt: null, overdue: false, at: h.sentAt });
    }
  }
  return out;
}

export function followUpItems(rows: { id: string; organizationName: string; stage: string; nextFollowUpAt: Date | null; lastActivityAt: Date }[], today: string): WorkItem[] {
  const out: WorkItem[] = [];
  for (const l of rows) {
    const s = followUpState(l, today);
    if (s !== "overdue" && s !== "today") continue;
    out.push({ key: `fu-${l.id}`, kind: "followup", title: l.organizationName, detail: FOLLOW_UP_LABEL[s], href: `/deals/${enc(l.id)}`, dueAt: day(l.nextFollowUpAt!), overdue: s === "overdue", at: l.lastActivityAt });
  }
  return out;
}

export function taskItems(rows: { id: string; title: string; status: string; dueAt: Date | null; updatedAt: Date; blockedReason?: string | null; ackPending?: boolean }[], today: string): WorkItem[] {
  return rows.filter((t) => isOpenTask(t.status)).map((t) => {
    const due = t.dueAt ? day(t.dueAt) : null;
    return { key: `tk-${t.id}`, kind: "task" as const, title: t.title, detail: t.status === "BLOCKED" ? (t.blockedReason ? `Blocked: ${t.blockedReason}` : "Blocked") : t.status === "IN_REVIEW" ? "Waiting for review" : t.status === "IN_PROGRESS" ? "In progress" : t.ackPending ? "New: confirm you have seen it" : "To do", href: `/tasks/${enc(t.id)}`, dueAt: due, overdue: !!due && due < today, at: t.updatedAt };
  });
}

/** Feasibility questions from Sales. The text stays on the page. */
export function feasibilityItems(rows: { id: string; createdAt: Date }[]): WorkItem[] {
  return rows.map((c) => ({ key: `fc-${c.id}`, kind: "approval" as const, title: "Feasibility check", detail: "Sales asks if your team can deliver this", href: "/feasibility", dueAt: null, overdue: false, at: c.createdAt }));
}

/** Hub items this person was asked to read and confirm. */
export function readItems(rows: { id: string; title: string; publishedAt: Date | null; updatedAt: Date }[]): WorkItem[] {
  return rows.map((c) => ({ key: `rd-${c.id}`, kind: "read" as const, title: c.title, detail: "Read it and confirm", href: `/hub/${enc(c.id)}`, dueAt: null, overdue: false, at: c.publishedAt ?? c.updatedAt }));
}

/** Work this person was asked to check. */
export function reviewItems(rows: { id: string; title: string; updatedAt: Date }[]): WorkItem[] {
  return rows.map((t) => ({ key: `rv-${t.id}`, kind: "task" as const, title: t.title, detail: "Finished: check the work and approve it", href: `/tasks/${enc(t.id)}`, dueAt: null, overdue: false, at: t.updatedAt }));
}

/** One item per queue that has something in it; the count is the number of records waiting. */
export function approvalItems(queues: Queue[], counts: number[], now: Date): WorkItem[] {
  return queues.flatMap((q, i) => (counts[i] > 0 ? [{ key: `ap-${q.key}`, kind: "approval" as const, title: `${counts[i]} ${q.label.toLowerCase()}`, detail: "Waiting for your decision", href: q.href, dueAt: null, overdue: false, at: now }] : []));
}

export const QUOTE_EXPIRY_DAYS = 7;
export function quoteItems(rows: { id: string; number: string; status: string; validUntil: Date; clientName: string }[], today: string, days = QUOTE_EXPIRY_DAYS): WorkItem[] {
  const end = addDays(today, days);
  return rows.filter((q) => q.status === "SENT" && day(q.validUntil) <= end).map((q) => {
    const v = day(q.validUntil);
    return { key: `qt-${q.id}`, kind: "quote" as const, title: `${q.number} · ${q.clientName}`, detail: v < today ? "Quotation has expired without an answer" : `Quotation expires ${v === today ? "today" : v}`, href: `/quotations/${enc(q.id)}`, dueAt: v, overdue: v < today, at: q.validUntil };
  });
}

export function overdueInvoiceItems(rows: { id: string; number: string; status: string; dueDate: Date; clientName: string }[], today: string): WorkItem[] {
  return rows.filter((i) => (i.status === "SENT" || i.status === "PARTIALLY_PAID") && day(i.dueDate) < today).map((i) => ({
    key: `iv-${i.id}`, kind: "invoice" as const, title: `${i.number} · ${i.clientName}`, detail: `Payment was due ${day(i.dueDate)}`, href: `/sales-invoices/${enc(i.id)}`, dueAt: day(i.dueDate), overdue: true, at: i.dueDate,
  }));
}

/**
 * Deals whose delivery is complete and which have no issued invoice yet: the Finance head's "raise the invoice" queue. It links to the deal
 * page, which Finance may open exactly because the deal is COMPLETED (`dealAccess`). A deal with only a draft invoice stays here until it is sent.
 * Overdue once it has waited `INVOICE_WAIT_DAYS` days, so a delivered project cannot sit un-billed unnoticed.
 */
export const INVOICE_WAIT_DAYS = 3;
export function toInvoiceItems(rows: { id: string; organizationName: string; lastActivityAt: Date; draftInvoices: number }[], today: string, days = INVOICE_WAIT_DAYS): WorkItem[] {
  return rows.map((d) => {
    const since = day(d.lastActivityAt);
    const late = since <= addDays(today, -days);
    return {
      key: `ti-${d.id}`, kind: "invoice" as const, title: d.organizationName.trim().slice(0, 120) || "A client",
      detail: d.draftInvoices > 0 ? "Delivery complete: the invoice is still a draft" : "Delivery complete: raise the invoice",
      href: `/deals/${enc(d.id)}`, dueAt: late ? since : null, overdue: late, at: d.lastActivityAt,
    };
  });
}

/**
 * Meetings: (1) I organise it and it ended with no outcome recorded (overdue: the organizer decides, nothing closes by itself);
 * (2) I am invited and have not answered, and it has not ended yet. Both link to the meeting.
 */
export function meetingItems(rows: { id: string; title: string; status: string; startsAt: Date; endsAt: Date; organizerId: string; myResponse: string | null }[], viewerId: string, now: Date): WorkItem[] {
  return rows.flatMap((m): WorkItem[] => {
    if (m.status !== "SCHEDULED") return [];
    const ended = m.endsAt.getTime() <= now.getTime();
    if (m.organizerId === viewerId && ended) return [{ key: `mt-${m.id}`, kind: "meeting", title: m.title, detail: "Meeting ended: record the outcome", href: `/meetings/${enc(m.id)}`, dueAt: day(m.endsAt), overdue: true, at: m.endsAt, meetingId: m.id }];
    if (m.organizerId !== viewerId && !ended && m.myResponse === "PENDING") return [{ key: `mt-${m.id}`, kind: "meeting", title: m.title, detail: "Invited: tell the organizer if you can attend", href: `/meetings/${enc(m.id)}`, dueAt: day(m.startsAt), overdue: false, at: m.startsAt }];
    return [];
  });
}

export function incidentItems(rows: { id: string; title: string; severity: string; createdAt: Date }[]): WorkItem[] {
  return rows.map((i) => ({ key: `in-${i.id}`, kind: "incident" as const, title: i.title, detail: `Assigned to you · ${i.severity.toLowerCase()}`, href: `/incidents/${enc(i.id)}`, dueAt: null, overdue: false, at: i.createdAt }));
}

/** Overdue, then due today, then the rest newest first. */
export function sortMyWork(items: WorkItem[], today: string): WorkItem[] {
  const rank = (i: WorkItem) => (i.overdue ? 0 : i.dueAt === today ? 1 : 2);
  return [...items].sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 ? (a.dueAt ?? "").localeCompare(b.dueAt ?? "") : 0) || b.at.getTime() - a.at.getTime() || a.key.localeCompare(b.key));
}

export function myWork(parts: WorkItem[][], today: string): WorkItem[] {
  const seen = new Set<string>();
  return sortMyWork(parts.flat().filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true))), today);
}
