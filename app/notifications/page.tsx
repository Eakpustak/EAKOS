import { can } from "@/lib/permissions";
import Link from "next/link";
import { Bell, BellOff, CalendarClock, CheckCheck, FileSpreadsheet } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDateTime, parseDueDate, todayStr } from "@/lib/tasks";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { NOTIFICATION_KINDS, notificationKind, notificationPath } from "@/lib/notification-link";
import { INVOICE_HORIZON_DAYS, PAGE_SIZE, addDays, comingUp, holidayReminders, invoiceReminders, notificationWhere, parseNotificationFilters } from "@/lib/notification-center";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";

import { Pager, Segmented, listHref, param } from "@/lib/list-ui";
import { markAllNotificationsRead } from "../tasks/actions";
import { setNotificationRead } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Notifications" };
type SP = Record<string, string | string[] | undefined>;

export default async function Notifications(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const f = parseNotificationFilters({ view: param(searchParams.view, 10), kind: param(searchParams.kind, 20), page: param(searchParams.page, 6) });
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const where = notificationWhere(user.id, f);
  const finance = can(user, "finance.records.read");
  const [total, items, unreadTotal, holidays, invoices] = await Promise.all([
    db.notification.count({ where }),
    db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    db.holiday.findMany({ where: relevantHolidayWhere(todayDate), orderBy: { date: "asc" }, select: { id: true, date: true, name: true, type: true, recurring: true } }),
    finance
      ? db.salesInvoice.findMany({
        where: { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lte: parseDueDate(addDays(today, INVOICE_HORIZON_DAYS))! } },
        orderBy: { dueDate: "asc" }, take: 20, select: { id: true, number: true, status: true, dueDate: true, client: { select: { name: true } } },
      })
      : Promise.resolve([]),
  ]);
  const upcoming = comingUp(
    holidayReminders(upcomingOccurrences(holidays, today, 10), today),
    invoiceReminders(invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, client: i.client.name, dueDate: i.dueDate.toISOString().slice(0, 10) })), today),
  );
  const filtered = f.view === "unread" || !!f.kind;
  const here = listHref("/notifications", { view: f.view === "unread" ? "unread" : "", kind: f.kind, page: f.page > 1 ? f.page : null });
  const href = (over: { view?: string; kind?: string; page?: number | null }) =>
    listHref("/notifications", { view: (over.view ?? f.view) === "unread" ? "unread" : "", kind: over.kind ?? f.kind, page: over.page ?? null });

  return (
    <Shell>
      <PageHeader
        title="Notifications"
        description="Seeing a notification is not the same as acting on it. Open the item to respond."
        actions={unreadTotal > 0 && (
          <form action={markAllNotificationsRead}>
            <SubmitButton className="quiet"><CheckCheck className="ic" aria-hidden="true" />Mark all as read</SubmitButton>
          </form>
        )}
      />

      {f.page === 1 && upcoming.length > 0 && (
        <section className="card mb-4" aria-labelledby="coming">
          <div className="card-head"><h2 id="coming">Coming up</h2><span className="muted">Not stored; disappears when the date passes</span></div>
          <ul className="list">
            {upcoming.map((r) => (
              <li key={r.key}>
                <span className="ico">{r.kind === "holiday" ? <CalendarClock className="ic" aria-hidden="true" /> : <FileSpreadsheet className="ic" aria-hidden="true" />}</span>
                <div className="grow">
                  <Link href={r.href}>{r.title}</Link>
                  <span className={`sub-line ${r.overdue ? "overdue" : "muted"}`}>{r.detail}{r.overdue ? " · overdue" : ""}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Segmented label="Notification view" items={[
        { label: "All", href: href({ view: "all" }), active: f.view === "all" },
        { label: "Unread", href: href({ view: "unread" }), active: f.view === "unread", count: unreadTotal },
      ]} />
      <form className="filters card" method="get" action="/notifications">
        {f.view === "unread" && <input type="hidden" name="view" value="unread" />}
        <Field id="kind" label="About"><select id="kind" name="kind" defaultValue={f.kind}><option value="">Everything</option>{NOTIFICATION_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton>{f.kind && <Link className="btn quiet" href={href({ kind: "" })}>Clear</Link>}</div>
      </form>

      <div className="table-wrap">
        {items.length === 0 ? (
          <EmptyState icon={BellOff} title="No notifications">{filtered ? "Nothing matches this view." : "You will be notified here when work or a handover is sent to you."}</EmptyState>
        ) : (
          <ul className="list">
            {items.map((n) => {
              const to = notificationPath(n);
              const kind = notificationKind(n);
              return (
                <li key={n.id} className={n.readAt ? "" : "unread"}>
                  <span className={`ico k-${kind.kind}`}><Bell className="ic" aria-hidden="true" /></span>
                  <div className="grow">
                    <span className="kind-label">{kind.label}</span>
                    <div>{to ? <Link href={to}>{n.title}</Link> : <b>{n.title}</b>}</div>
                    <span className="sub-line muted"><time dateTime={n.createdAt.toISOString()}>{fmtDateTime(n.createdAt)}</time>{n.emailStatus === "SENT" ? " · Also emailed" : ""}</span>
                  </div>
                  <form action={setNotificationRead}>
                    <input type="hidden" name="id" value={n.id} />
                    <input type="hidden" name="read" value={n.readAt ? "0" : "1"} />
                    <input type="hidden" name="back" value={here} />
                    <SubmitButton className="btn quiet sm">{n.readAt ? "Mark unread" : "Mark read"}</SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <Pager page={f.page} total={total} pageSize={PAGE_SIZE} href={(p) => href({ page: p > 1 ? p : null })} />
    </Shell>
  );
}
