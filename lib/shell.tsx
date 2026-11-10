import { can } from "./permissions";
import { Building2 } from "lucide-react";
import { requireUser } from "./auth";
import { DONE_STATUSES } from "./incidents";
import { db } from "./db";
import SignOutButton from "./signout";
import { headDepartmentIdsOf } from "./assignment";
import { NavItem, ShellFrame } from "./shell-client";



import { documentReadWhere } from "./documents";


import { attentionCount } from "./renewals";
import { todayStr } from "./tasks";

import { Avatar, DepartmentTags } from "./ui";
import { sortForDisplay } from "./memberships";

export async function Shell({ children, allowPasswordChange }: { children: React.ReactNode; allowPasswordChange?: boolean }) {
  const user = await requireUser({ allowPasswordChange });
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });
  const awaitingHandovers = await db.handover.count({ where: { receiverId: user.id, status: "PENDING" } });
  const openCaseItems = await db.caseItem.count({ where: { ownerId: user.id, status: "OPEN", case: { status: "OPEN", subjectId: { not: user.id } } } });
  const assignedService = await db.serviceRequest.count({ where: { assigneeId: user.id, requesterId: { not: user.id }, status: { in: ["OPEN", "IN_PROGRESS"] } } });
  // No scheduler yet: the sidebar count is computed here, only for people who may read renewals.
  const renewalRows = can(user, "operations.renewals.read") ? await db.renewal.findMany({ where: { status: "ACTIVE" }, select: { status: true, renewalDate: true, reminderDays: true }, take: 500 }) : [];
  const renewalsAttention = attentionCount(renewalRows.map((r) => ({ status: r.status, renewalDate: r.renewalDate.toISOString().slice(0, 10), reminderDays: r.reminderDays })), todayStr());
  // Technology only: unresolved incidents assigned to me, plus unassigned ones for the head.
  const openIncidents = can(user, "tech.assets.read") ? await db.incident.count({ where: { status: { notIn: [...DONE_STATUSES] }, OR: [{ assigneeId: user.id }, ...(can(user, "tech.team.head") ? [{ assigneeId: null }] : [])] } }) : 0;
  // Company Pulse: the Administrator is told how many updates wait for review.
  const pulseReview = can(user, "admin.pulse.manage") ? await db.pulseUpdate.count({ where: { status: "IN_REVIEW" } }) : 0;
  const ownDocs = await db.employeeDocument.count({ where: documentReadWhere(user) });
  const primary = user.memberships.find((m) => m.isPrimary) ?? user.memberships[0];

  const departments = sortForDisplay(user.memberships);
  const others = departments.filter((m) => m !== primary);

  // Navigation grouped by what people are trying to do. A group only shows when it has something in it.
  const groups: { label: string | null; items: React.ReactNode[] }[] = [
    {
      label: null,
      items: [
        <NavItem key="home" href="/" label="My work" icon="work" />,
        <NavItem key="search" href="/search" label="Search" icon="search" />,
        <NavItem key="tasks" href="/tasks" label="Tasks" icon="tasks" />,
        headDepartmentIdsOf(user).length > 0 && <NavItem key="department" href="/department" label="My department" icon="department" />,
        <NavItem key="handovers" href="/handovers" label="Handovers" icon="handovers" count={awaitingHandovers} countLabel="awaiting your response" />,
        <NavItem key="projects" href="/projects" label="Projects" icon="projects" />,
        (can(user, "hr.checklists.manage") || openCaseItems > 0) && <NavItem key="checklists" href="/checklists" label="Checklists" icon="checklists" count={openCaseItems} countLabel="assigned to you" />,
        can(user, "sales.leads.read") && <NavItem key="leads" href="/leads" label="Leads" icon="leads" />,
        can(user, "sales.pipeline.read") && <NavItem key="pipeline" href="/pipeline" label="Pipeline summary" icon="pipeline" />,
      ],
    },
    {
      label: "Tools",
      items: [
        <NavItem key="apps" href="/apps" label="Applications" icon="apps" />,
        <NavItem key="status" href="/status" label="Service status" icon="monitoring" />,
      ],
    },
    {
      label: "People & time",
      items: [
        <NavItem key="leave" href="/leave" label="Leave" icon="leave" />,
        <NavItem key="holidays" href="/holidays" label="Holidays" icon="holidays" />,
        <NavItem key="directory" href="/directory" label="Directory" icon="people" />,
        can(user, "hr.leave.read_all") && <NavItem key="hr" href="/hr" label="HR overview" icon="hr" />,
        (can(user, "hr.documents.read_all") || ownDocs > 0) && <NavItem key="docs" href="/documents" label={can(user, "hr.documents.read_all") ? "Employee documents" : "Documents"} icon="documents" />,
      ],
    },
    {
      label: "Money & requests",
      items: [
        <NavItem key="expenses" href="/expenses" label="Expenses" icon="expenses" />,
        <NavItem key="purchases" href="/purchases" label="Purchases" icon="purchases" />,
        <NavItem key="service" href="/service-requests" label="Service requests" icon="service" count={assignedService} countLabel="assigned to you" />,
        can(user, "operations.vendors.read") && <NavItem key="vendors" href="/vendors" label="Vendors" icon="vendors" />,
        can(user, "finance.records.read") && <NavItem key="invoices" href="/invoices" label="Invoices & quotes" icon="invoices" />,
        can(user, "finance.records.read") && <NavItem key="quotations" href="/quotations" label="Sales quotations" icon="invoices" />,
        can(user, "finance.records.read") && <NavItem key="sales-invoices" href="/sales-invoices" label="Sales invoices" icon="invoices" />,
        can(user, "finance.records.read") && <NavItem key="clients" href="/clients" label="Clients" icon="people" />,
        can(user, "finance.records.manage") && <NavItem key="doc-templates" href="/document-templates" label="Document templates" icon="invoices" />,
        can(user, "operations.renewals.read") && <NavItem key="renewals" href="/renewals" label="Renewals" icon="renewals" count={renewalsAttention} countLabel="due soon or overdue" />,
      ],
    },
    {
      label: "Technology",
      items: can(user, "tech.assets.read") ? [
        <NavItem key="assets" href="/assets" label="Technical assets" icon="assets" />,
        <NavItem key="incidents" href="/incidents" label="Incidents" icon="incidents" count={openIncidents} countLabel="need your attention" />,
        <NavItem key="releases" href="/releases" label="Releases" icon="releases" />,
      ] : [],
    },
    {
      label: "Company",
      items: [
        <NavItem key="pulse" href="/pulse" label="Company Pulse" icon="pulse" count={pulseReview} countLabel="waiting for review" />,
        <NavItem key="hub" href="/hub" label="Company hub" icon="hub" />,
        <NavItem key="notifications" href="/notifications" label="Notifications" icon="bell" count={unread} />,
        <NavItem key="settings" href="/settings" label="Account settings" icon="settings" />,
      ],
    },
    {
      label: "Administration",
      items: user.systemRole === "ADMIN" ? [
        <NavItem key="people" href="/admin/users" label="Manage people" icon="admin" />,
        <NavItem key="roles" href="/admin/project-roles" label="Project roles" icon="projects" />,
        <NavItem key="email" href="/admin/email" label="Email" icon="email" />,
        <NavItem key="access" href="/admin/access" label="Access" icon="access" />,
        <NavItem key="audit" href="/admin/audit" label="Audit log" icon="audit" />,
        <NavItem key="backups" href="/admin/backups" label="Backups" icon="backups" />,
      ] : [],
    },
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
        const items = g.items.filter(Boolean);
        if (items.length === 0) return null;
        return (
          <nav key={g.label ?? "main"} aria-label={g.label ?? "Main"} className="nav-group">
            {g.label && <div className="nav-label">{g.label}</div>}
            <div className="nav">{items}</div>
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
  return <ShellFrame sidebar={sidebar} context={context} unread={unread} userName={user.displayName}>{children}</ShellFrame>;
}
