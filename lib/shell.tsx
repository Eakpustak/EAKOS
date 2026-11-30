import { can } from "./permissions";
import { Building2 } from "lucide-react";
import { requireUser } from "./auth";
import { DONE_STATUSES } from "./incidents";
import { db } from "./db";
import SignOutButton from "./signout";
import { headDepartmentIdsOf } from "./assignment";
import { NavItem, NavSection, ShellFrame } from "./shell-client";
import { PresenceBeat } from "./presence-client";
import { navGroups } from "./nav";
import { unreadCount } from "./shell-counts";
import { loadQueueCounts } from "./approvals-server";
import { documentReadWhere } from "./documents";
import { attentionCount } from "./renewals";
import { todayStr } from "./tasks";
import { Avatar, DepartmentTags } from "./ui";
import { sortForDisplay } from "./memberships";

export async function Shell({ children, allowPasswordChange }: { children: React.ReactNode; allowPasswordChange?: boolean }) {
  const user = await requireUser({ allowPasswordChange });
  const now = new Date();
  // One round of parallel queries instead of ten in a row: every page waits on this before it can render.
  const [unread, awaitingHandovers, openCaseItems, assignedService, renewalRows, openIncidents, pulseReview, ownDocs, ownSalary, meetingsNeedOutcome, decisionQueues] = await Promise.all([
    unreadCount(user.id),
    db.handover.count({ where: { receiverId: user.id, status: "PENDING" } }),
    db.caseItem.count({ where: { ownerId: user.id, status: "OPEN", case: { status: "OPEN", subjectId: { not: user.id } } } }),
    db.serviceRequest.count({ where: { assigneeId: user.id, requesterId: { not: user.id }, status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    // No scheduler yet: the sidebar count is computed here, only for people who may read renewals.
    can(user, "operations.renewals.read") ? db.renewal.findMany({ where: { status: "ACTIVE" }, select: { status: true, renewalDate: true, reminderDays: true }, take: 500 }) : Promise.resolve([]),
    // Technology only: unresolved incidents assigned to me, plus unassigned ones for the head.
    can(user, "tech.assets.read") ? db.incident.count({ where: { status: { notIn: [...DONE_STATUSES] }, OR: [{ assigneeId: user.id }, ...(can(user, "tech.team.head") ? [{ assigneeId: null }] : [])] } }) : Promise.resolve(0),
    // Company Pulse: the Administrator is told how many updates wait for review.
    can(user, "admin.pulse.manage") ? db.pulseUpdate.count({ where: { status: "IN_REVIEW" } }) : Promise.resolve(0),
    db.employeeDocument.count({ where: documentReadWhere(user) }),
    // Anyone with a salary record sees "My salary"; the HR head always sees the section.
    db.salaryRevision.count({ where: { employeeId: user.id } }),
    // Meetings I organise that ended with no outcome recorded (never closed automatically; the organizer decides).
    db.meeting.count({ where: { organizerId: user.id, status: "SCHEDULED", endsAt: { lte: now } } }),
    // Approvers only (no queues means no queries): shared with Home and /approvals through the request cache.
    loadQueueCounts(user),
  ]);
  const decisions = decisionQueues.queues.length > 0 ? decisionQueues.counts.reduce((a, b) => a + b, 0) : undefined;
  const renewalsAttention = attentionCount(renewalRows.map((r) => ({ status: r.status, renewalDate: r.renewalDate.toISOString().slice(0, 10), reminderDays: r.reminderDays })), todayStr());
  const primary = user.memberships.find((m) => m.isPrimary) ?? user.memberships[0];

  const departments = sortForDisplay(user.memberships);
  const others = departments.filter((m) => m !== primary);

  // Navigation grouped by journey (V3 3.3); the rules and permission keys live in lib/nav.ts. Empty groups are dropped there.
  const groups = navGroups(user, headDepartmentIdsOf(user).length > 0, { unread, awaitingHandovers, openCaseItems, assignedService, renewalsAttention, openIncidents, pulseReview, ownDocs, ownSalary, meetingsNeedOutcome, decisions });

  // Command palette (⌘K): every page this person's sidebar offers, plus the common "new" actions they may start.
  const palette = [
    ...[
      { label: "New task", href: "/tasks/new" },
      { label: "Request leave", href: "/leave/new" },
      { label: "Submit an expense", href: "/expenses/new" },
      { label: "Request a purchase", href: "/purchases/new" },
      { label: "New service request", href: "/service-requests/new" },
      { label: "Schedule a meeting", href: "/meetings/new" },
      ...(can(user, "sales.leads.create") ? [{ label: "New lead", href: "/leads/new" }] : []),
    ].map((a) => ({ ...a, group: "Create", kind: "action" as const })),
    ...groups.flatMap((g) => g.items.map((i) => ({ label: i.label, href: i.href, group: g.label ?? "Workspace" }))),
    { label: "Notifications", href: "/notifications", group: "Account" },
    { label: "Account settings", href: "/settings", group: "Account" },
  ];

  const sidebar = (
    <>
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">EP</span>
        <span className="brand-name">EAK PUSTAK<small>Workspace</small></span>
      </div>
      <div className="workspace-chip">
        <Building2 className="ic" aria-hidden="true" />
        <div>
          <b>{primary?.department.name ?? "No department"}</b>
          <span>{others.length ? `Also in ${others.map((m) => m.department.name).join(", ")}` : primary ? "Your department" : "Ask an administrator to add you"}</span>
        </div>
      </div>
      {groups.map((g) => {
        const items = g.items.map((i) => <NavItem key={i.key} href={i.href} label={i.label} icon={i.icon} count={i.count} countLabel={i.countLabel} />);
        return (
          <nav key={g.label ?? "main"} aria-label={g.label ?? "Main"} className="nav-group">
            {g.label
              ? <NavSection label={g.label} hrefs={g.items.map((i) => i.href)} total={g.items.reduce((a, i) => a + (i.count ?? 0), 0)} defaultCollapsed={g.collapsed}>{items}</NavSection>
              : <div className="nav">{items}</div>}
          </nav>
        );
      })}
      <div className="sidebar-foot">
        <Avatar name={user.displayName} />
        <div className="who"><b>{user.displayName}</b><span>{user.email}</span></div>
        <SignOutButton />
      </div>
    </>
  );
  const context = (
    <>
      <Building2 className="ic" aria-hidden="true" />
      <DepartmentTags memberships={user.memberships} />
    </>
  );
  return <ShellFrame sidebar={sidebar} context={context} unread={unread} userName={user.displayName} palette={palette}><PresenceBeat />{children}</ShellFrame>;
}
