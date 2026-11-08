import Link from "next/link";
import { Bell, BellOff, CheckCheck } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDateTime } from "@/lib/tasks";
import { EmptyState, PageHeader } from "@/lib/ui";
import { notificationKind, notificationPath } from "@/lib/notification-link";
import { markAllNotificationsRead } from "../tasks/actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

export default async function Notifications() {
  const user = await requireUser();
  const items = await db.notification.findMany({
    where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50,
  });
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <Shell>
      <PageHeader
        title="Notifications"
        description="Seeing a notification is not the same as acting on it. Open the item to respond."
        actions={unread > 0 && (
          <form action={markAllNotificationsRead}>
            <SubmitButton className="quiet"><CheckCheck className="ic" aria-hidden="true" />Mark all as read</SubmitButton>
          </form>
        )}
      />
      <div className="table-wrap">
        {items.length === 0 ? (
          <EmptyState icon={BellOff} title="No notifications">You will be notified here when work or a handover is sent to you.</EmptyState>
        ) : (
          <ul className="list">
            {items.map((n) => {
              const href = notificationPath(n);
              const kind = notificationKind(n);
              return (
                <li key={n.id} className={n.readAt ? "" : "unread"}>
                  <span className={`ico k-${kind.kind}`}><Bell className="ic" aria-hidden="true" /></span>
                  <div className="grow">
                    <span className="kind-label">{kind.label}</span>
                    <div>{href ? <Link href={href}>{n.title}</Link> : <b>{n.title}</b>}</div>
                    <span className="sub-line muted"><time dateTime={n.createdAt.toISOString()}>{fmtDateTime(n.createdAt)}</time>{n.emailStatus === "SENT" ? " · Also emailed" : ""}</span>
                  </div>
                  {!n.readAt && <span className="badge head">Unread</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Shell>
  );
}
