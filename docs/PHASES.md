# Implementation Roadmap
## EAK PUSTAK Workspace

This roadmap prioritizes a reliable coordination foundation before building every department feature. Each phase must be reviewed against the actual repository and available team capacity.

## Phase 0 — Discovery and technical baseline

**Purpose:** remove dangerous assumptions before implementation.

Deliverables:
- Inspect repository, framework, package manager and deployment.
- Identify existing authentication, database and migrations.
- Document current architecture and conventions.
- Confirm initial departments, roles and user count.
- Confirm hosting, backups, email and file storage constraints.
- Validate this PRD with stakeholders.
- Record technical decisions in `MEMORY.md`.

Exit criteria:
- Existing system is understood.
- Stack is selected based on evidence, not preference.
- P0 requirements and access matrix are approved.
- Deployment and rollback approach is known.

## Phase 1 — Identity and organization (P0)

Deliverables:
- Sign-in, sign-out and account activation.
- User profile and account status.
- Department management and membership.
- Role/permission model and scoped authorization.
- Shared application shell and permission-aware navigation.
- Basic employee directory.
- Audit events for account and permission changes.

Acceptance:
- Admin can invite and deactivate users.
- User can belong to multiple departments/projects.
- Unauthorized API requests are denied.
- HR-sensitive fields are not exposed to ordinary users or generic administrators.
- Authorization tests cover cross-department and cross-user access.

> Status 2026-11-15: account settings added (change own password and name; temporary passwords must be replaced; admin password reset; password change ends all sign-ins). See `MEMORY.md` section 21.

## Phase 2 — Tasks and personal workspace (P0)

Deliverables:
- My Work dashboard.
- Task create, assign, reassign and update.
- Task comments and activity.
- Due dates, priority, filters and overdue views.
- In-app notifications for assignment and mentions.

Acceptance:
- Task owner and history are persisted.
- Assignee can find assigned work.
- Unauthorized users cannot read or modify tasks.
- Failed writes do not show false success.
- Empty, loading, error and mobile states are verified.

## Phase 3 — Handover and coordination (P0)

> Status 2026-11-08: implemented; state machine and access rules unit-tested, migration applied to PostgreSQL 16, build passes. Server actions not yet run against a live Prisma engine. Reassignment and automatic escalation are not done. See `MEMORY.md` section 14.

Deliverables:
- Handover create/detail screens.
- Sender, receiver, departments, context, due date and linked source record.
- Accept, reject and clarification actions.
- Event history and notification.
- Pending acknowledgement views.
- Management summary of unacknowledged and overdue handovers.

Acceptance:
- Receiver action is required for acknowledgement.
- Sender cannot forge acceptance.
- Invalid state transitions are rejected server-side.
- Every transition is recorded.
- Duplicate submissions/retries do not create inconsistent state.

## Phase 4 — Company Hub and CMS (P1)

> Status 2026-11-09: written (announcements, policies/SOPs, resource links; draft/publish/unpublish/archive; department audiences; version history; search). Rules unit-tested (25 tests). NOT built or run against a database. Rich text, scheduled publishing and a separate approval step are not done. See `MEMORY.md` section 15.

Deliverables:
- Announcements and resources.
- Policy/SOP content.
- Draft, publish, unpublish/archive lifecycle.
- Audience restrictions.
- Basic version history.
- CMS management screens.

Acceptance:
- Only authorized publishers can publish.
- Audience restrictions apply to pages, search and notifications.
- Draft content is not visible to unauthorized audiences.
- Rich text is safely rendered.

## Phase 5 — Sales CRM and projects (P1)

> Status 2026-11-10: slice 1 written (leads, ownership, pipeline, timeline, follow-ups; 19 rule tests). Projects, milestones and the lead-linked Sales to Technology handover are NOT done. Nothing built or run against a database. See `MEMORY.md` section 16.

> Status 2026-11-15: COMPLETE as written. The last deliverable, permission-aware management summaries, is `/pipeline` (counts only; Sales head and Management head; MEMORY 21). Everything in this phase is built and unit-tested but has never run against a live Prisma engine or database.

> Status 2026-11-12: slice 2 (lead-linked delivery handover, MEMORY 17) and slice 3 (projects, members, milestones, project tasks, project from an accepted handover, MEMORY 18) are written, built and unit-tested. Not yet run against a live Prisma engine. Management pipeline summaries are NOT done.

Deliverables:
- Lead database and ownership.
- Lead interaction timeline.
- Follow-up dates and tasks.
- Sales pipeline.
- Project creation, membership and milestones.
- Handover from Sales to Technology/Operations.
- Permission-aware management summaries.

Acceptance:
- Leads have clear ownership and stage.
- Follow-up tasks are actionable.
- Cross-department delivery handover retains source context.
- Sales data is not exposed to users without permission.

## Phase 6 — HR essentials (P1)

> Status 2026-11-18: COMPLETE as written. Slice 5 is the restricted document register (MEMORY 24): private volume, authorized and audited downloads. Everything in this phase is written and unit-tested but has never been built or run against a database. Retention, version history and malware scanning are NOT done.

> Status 2026-11-17: slice 4 written: checklist counts on the HR overview (MEMORY 23). Only the restricted document register is NOT done. Nothing built or run against a database.

> Status 2026-11-16: slice 3 written: onboarding/offboarding checklists (MEMORY 22). The restricted document register and an HR-dashboard checklist widget are NOT done. Templates and default owners are unconfirmed.

> Status 2026-11-14: slice 2 written: company holiday calendar and a read-only HR overview (MEMORY 20), on top of slice 1 leave requests (MEMORY 19). Leave types, balances and the approval chain are UNCONFIRMED assumptions. Onboarding/offboarding checklists and the restricted document register are NOT done.

Deliverables:
- Leave request and approval flow.
- Onboarding/offboarding checklists.
- Restricted employee document register.
- Company holiday calendar.
- HR-specific dashboard.

Acceptance:
- Leave transitions and approver permissions are enforced.
- Employee documents use private storage and authorized downloads.
- Managers see only permitted fields.
- Audit events exist for sensitive access and changes where appropriate.

## Phase 7 — Operations and finance administration (P2)

> Status 2026-11-22: slice 4 written: internal service requests (MEMORY 28). Remaining: invoice/quotation register, renewal reminders. Nothing built or run against a database.

> Status 2026-11-28: Phase 8 COMPLETE as written. Technical SOPs reuse the Company Hub (MEMORY 34). Nothing built or run against a database.

> Status 2026-11-27: Phase 8 slice 3 written: deployment/release records (MEMORY 33). Only technical SOPs remain in Phase 8.

> Status 2026-11-26: Phase 8 slice 2 written: incident records (MEMORY 32). Releases and SOPs not done.

> Status 2026-11-25: Phase 8 slice 1 written: technical asset inventory (MEMORY 31). Releases, incidents and SOPs not done.

> Status 2026-11-24: slice 6 written: renewals (MEMORY 30). All Phase 7 deliverables are now written; none built against the Prisma client.

> Status 2026-11-23: slice 5 written: invoice/quotation register (MEMORY 29). Remaining: renewal reminders. Nothing built against the Prisma client; migrations 1-16 applied to a real PostgreSQL.

> Status 2026-11-21: slice 3 written: purchase requests and approvals (MEMORY 27), referencing the vendor register. Remaining: service requests, invoice/quotation register, renewal reminders. Nothing built or run against a database.

> Status 2026-11-20: slice 2 written: vendor register (MEMORY 26). Remaining: service requests, purchase requests, invoice/quotation register, renewal reminders. Nothing built or run against a database.

> Status 2026-11-19: slice 1 written: expense submission, approval and payment status (MEMORY 25). Service requests, purchase requests, vendor register, invoice/quotation register and renewal reminders are NOT done. Nothing built or run against a database.

Deliverables:
- Internal service requests.
- Purchase requests and approvals.
- Vendor register.
- Expense submissions and approval.
- Invoice/quotation and payment-status register.
- Subscription/domain/hosting renewal reminders.

Acceptance:
- Approval chain is explicit and auditable.
- Amounts use integer minor units and currency.
- No claim of full accounting or GST compliance.
- Access to financial records is scoped.

## Phase 8 — Technology operations (P2)

Deliverables:
- Technical asset inventory.
- Deployment/release records.
- Incident records.
- Technical SOPs.
- GitHub links/integration where justified.

Acceptance:
- GitHub remains source of truth for code and PRs.
- Secrets are never stored in plain text in asset records.
- Technical asset access is restricted.
- Incident history is traceable.

## Phase 9 — Hardening and rollout

> Status 2026-11-29: started. Document restore added to `restore.sh`; rollout plan, rollback table and known limitations are in `docs/ROLLOUT.md` (MEMORY 35). Security review, DB-backed access tests, restore exercise, monitoring, accessibility and UAT are NOT done; they need Docker + Postgres.
# EAKOS V2 — Product Roadmap & Implementation Plan

**Version:** 2.0  
**Status:** Planning  
**Project:** EAK PUSTAK Operations System (EAKOS)  
**Approach:** Incremental development, backward compatibility and phased releases.

> V2 status 2026-11-09 (latest): Phase 4.3 company logo COMPLETED as written (MEMORY 65): upload, replace and remove on the template page; shown on both print views, the preview and both PDFs. Layout/typography choices and a per-document template snapshot are still not built. Not run against a database.
>
> V2 status 2026-11-09 (later): Phase 4.1 and 4.2 "Generate PDF" COMPLETED as written: real server-side PDF download for sales invoices and quotations (MEMORY 64). Not run against a database.

> V2 status 2026-11-08: started. Phase 4.3 template management written (company details, accent, footer, payment info, default quotation terms, numbering; logo not done; MEMORY 50). Phase 4.2 quotations written (MEMORY 49). Phase 4.1 invoices written (MEMORY 47-48). Phase 3.2 and 3.3 employee document library and visibility written (MEMORY 45). Phase 3.1 holiday calendar written (month/year views, types, recurrence, edit; MEMORY 44). Phase 2.3 (lead owner = creator) and 2.4 (lead search/filters) written (MEMORY 43). Phase 2.2 written: configurable project roles, owner shown as "Project owner" (MEMORY 42). Phase 2.1 slice 1 written: searchable directory, profiles, designation and joining date (MEMORY 41). Phase 1.3 dashboard revamp written (MEMORY 40; service availability not built, no monitoring exists). Phase 1.2 done except file-upload progress: button-level loading, duplicate-submit prevention, safer confirm dialog (MEMORY 37), success toasts and navigation progress bar (MEMORY 38). Everything else in V2 is not started.

---

## 1. Vision

Transform EAKOS from a basic internal management application into a professional, centralized business operations platform.

V2 will focus on:

- Better user experience and professional design.
- Centralized employee and project management.
- Improved HR and document management.
- Business finance operations.
- Infrastructure monitoring and incident management.
- GitHub and release management.
- Centralized employee application access.

The existing V1 functionality must remain stable while V2 is developed.

---

# 2. Phase-wise Implementation

## Phase 1 — UI/UX Revamp & Core Experience

**Priority:** Critical

### 1.1 Professional Design System

Replace the current inconsistent visual styling with a professional, cohesive design system.

Requirements:

- Establish a consistent colour palette.
- Introduce professional typography.
- Standardize spacing, padding, borders and shadows.
- Improve cards, tables, dialogs and forms.
- Improve sidebar and navigation.
- Ensure consistent styling across every module.
- Support responsive desktop and mobile layouts.
- Avoid excessive gradients, unnecessary animations and generic AI-generated aesthetics.

**Design direction:** Modern enterprise SaaS, clean, minimal and professional.

### 1.2 Application Loading & Feedback System

Users must always know when an operation is happening.

Implement:

- Global page loading indicators.
- Button-level loading states.
- Skeleton loaders.
- Form submission progress.
- File upload progress.
- Table loading states.
- Success notifications.
- Error notifications.
- Confirmation dialogs for destructive operations.
- Disabled buttons during ongoing submissions.
- Prevention of duplicate form submissions.

Every important action must provide visible feedback.

### 1.3 Dashboard Revamp

Replace the existing basic dashboard with an operational overview.

Suggested widgets:

- Total employees.
- Active projects.
- Open leads.
- Pending tasks.
- Upcoming holidays.
- Recent activities.
- Pending approvals.
- Outstanding invoices.
- Service availability.
- Active incidents.

Dashboard widgets should respect user roles and permissions.

---

## Phase 2 — Employee, Project & Lead Management

**Priority:** Critical

### 2.1 Employee Management

Build a searchable employee management system.

Requirements:

- Employee directory.
- Employee profiles.
- Search by name, email and designation.
- Department filters.
- Employment status filters.
- Employee joining dates.
- Role and department management.
- Employee activity overview.
- Employee-specific documents.
- Employee access management.

### 2.2 Project Management Revamp

Fix the existing project people and role assignment system.

Problems to address:

- Incorrect or confusing ownership labels.
- Inconsistent project member roles.
- Incorrect display of project owners.

Required behaviour:

- Every project has one clearly identified project owner.
- Project members have explicitly assigned roles.
- Roles must be configurable and consistent.
- Display employee names and actual assigned roles.
- Prevent duplicate project memberships.
- Allow authorized administrators to modify assignments.

Example:

| Employee | Project Role |
|---|---|
| Yash | Project Manager |
| Employee B | Developer |
| Employee C | Reviewer |

The displayed role must come from the actual project membership record, not an incorrect inferred label.

### 2.3 Lead Management

Simplify lead ownership.

New behaviour:

- The employee creating a lead automatically becomes its owner.
- Remove the manual owner toggle from the lead creation form.
- Admins can reassign leads when necessary.
- Track lead creation and ownership changes.
- Maintain lead activity history.

### 2.4 Lead Search & Filters

Implement:

- Search by company.
- Search by contact name.
- Search by email.
- Search by phone number.
- Filter by lead status.
- Filter by assigned employee.
- Filter by creation date.
- Filter by source.

---

## Phase 3 — HR, Holidays & Employee Documents

**Priority:** High

### 3.1 Holiday Management

Redesign the holiday calendar.

The current year-wise toggle should be replaced with two clear viewing modes:

1. Monthly Calendar View.
2. Yearly Overview.

Requirements:

- Month navigation.
- Year navigation.
- Search holidays.
- Filter by holiday type.
- Add, edit and delete holidays.
- Configure holidays for specific years.
- Support recurring holidays where appropriate.
- Display upcoming holidays on the dashboard.

Both views must use the same underlying holiday records.

### 3.2 Employee Document Management

Revamp employee documents.

Requirements:

- Searchable document library.
- Employee-specific document association.
- Document categories.
- Upload and download functionality.
- Document preview.
- File metadata.
- Upload date and expiry date.
- Document status.
- Role-based access control.
- Clear document visibility settings.

### 3.3 Document Visibility

Replace confusing visibility toggles with clear options:

- Private: Only authorized administrators.
- Employee: Visible to the associated employee.
- Organization: Visible to authorized organizational users.

Document permissions must be enforced on the server, not just hidden in the interface.

### 3.4 Technical SOP Fix

Investigate and fix the Technical SOP opening issue.

Check:

- File storage paths.
- Document retrieval.
- Authorization.
- MIME types.
- Download and preview handling.
- Broken links.
- Browser compatibility.

Ensure SOP documents open correctly for authorized employees.

---

## Phase 4 — Finance: Invoices & Quotations

**Priority:** High

Introduce a business document management module.

### 4.1 Invoice Management

> Status 2026-11-09: PDF download built (`/api/sales-invoices/[id]/pdf`, MEMORY 64); the print view stays as a second option.

Requirements:

- Create invoices.
- Edit draft invoices.
- Assign invoices to clients.
- Add multiple line items.
- Configure quantities and prices.
- Calculate taxes and totals.
- Add discounts.
- Set due dates.
- Generate PDF invoices.
- Download and print invoices.
- Track invoice status.

Invoice statuses:

- Draft
- Sent
- Partially Paid
- Paid
- Overdue
- Cancelled

### 4.2 Quotation Management

> Status 2026-11-09: PDF download built (`/api/quotations/[id]/pdf`, MEMORY 64).

Requirements:

- Create quotations.
- Edit quotations.
- Add products or services.
- Configure pricing.
- Add terms and conditions.
- Set quotation expiry dates.
- Generate PDF quotations.
- Convert accepted quotations into invoices.
- Track quotation status.

Quotation statuses:

- Draft
- Sent
- Accepted
- Rejected
- Expired
- Converted

### 4.3 Template Management

> Status 2026-11-09: company logo built (MEMORY 65). Still open: layout and typography options, template snapshot on sent documents.

Administrators should be able to customize invoice and quotation templates.

Customization options:

- Company logo.
- Company details.
- Brand colours.
- Header and footer.
- Payment information.
- Terms and conditions.
- Tax information.
- Document numbering format.
- Layout and typography.

Provide default templates so users can generate documents without configuring anything.

---

## Phase 5 — Infrastructure Monitoring & Incident Management

**Priority:** High

Integrate the existing Uptime Kuma installation with EAKOS.

### 5.1 Asset Monitoring

Use Uptime Kuma as the monitoring engine.

Monitor:

- Websites.
- Internal applications.
- APIs.
- Servers.
- Network endpoints.
- Business-critical services.

EAKOS should provide an overview of monitored assets.

Display:

- Service name.
- Current availability.
- Last status change.
- Response time.
- Uptime information.
- Related project or department.

### 5.2 Uptime Kuma Integration

Integration should use supported Uptime Kuma notifications and webhook mechanisms.

Requirements:

- Receive service-down events.
- Receive service-recovery events.
- Identify the affected service.
- Prevent duplicate incidents.
- Maintain event history.
- Display monitoring status inside EAKOS.

### 5.3 Incident Management

Automatically create an incident when a monitored service goes down.

Incident lifecycle:

1. Monitoring system detects downtime.
2. EAKOS receives the event.
3. EAKOS creates an incident.
4. Relevant administrators are notified.
5. Incident is assigned.
6. Investigation and resolution notes are recorded.
7. Recovery event is received.
8. Incident is updated and closed after verification.

Incident fields:

- Incident ID.
- Title.
- Description.
- Affected service.
- Severity.
- Status.
- Assigned employee.
- Created date.
- Resolved date.
- Root cause.
- Resolution notes.

Incident statuses:

- Open
- Investigating
- Identified
- Monitoring
- Resolved
- Closed

Keep incident records inside EAKOS. Uptime Kuma remains responsible for monitoring.

---

## Phase 6 — GitHub & Release Management

**Priority:** Medium

Integrate GitHub to improve project development visibility.

### 6.1 GitHub Integration

Requirements:

- Connect GitHub using secure OAuth or GitHub App authentication.
- Register repositories.
- Associate repositories with EAKOS projects.
- Display repository information.
- Track releases.
- Display release tags.
- Display release dates.
- Link to release notes.
- Track commit and deployment activity where available.

### 6.2 Release Management

Create a release management section.

Features:

- Project-wise releases.
- Version numbers.
- Release notes.
- GitHub release links.
- Release dates.
- Deployment status.
- Release history.

Potential future enhancements:

- Deployment webhooks.
- CI/CD status integration.
- Automated deployment notifications.
- Change history.

Do not turn EAKOS into a GitHub replacement. GitHub remains the source of truth for repositories and releases.

---

## Phase 7 — Centralized Employee Application Launcher

**Priority:** Critical

> Status 2026-11-09: slice 1 written (MEMORY 54): registry, access rules, employee dashboard, admin controls, access history, direct access. NOT done: SSO, seeding the initial applications, history retention. Nothing built against the Prisma client; migration not run.

Build an administrator-controlled application launcher.

The objective is to provide employees with one place to access the tools they need.

### 7.1 Application Registry

Administrators should be able to register applications.

Initial applications:

- GitHub
- Uptime Kuma
- Vaultwarden
- Leadfinder
- EAKOS
- Other internal business applications.

Application configuration:

- Application name.
- Application URL.
- Description.
- Icon.
- Category.
- Assigned roles.
- Assigned employees.
- Visibility status.
- SSO configuration.
- Health-check configuration.

### 7.2 Employee Application Dashboard

Employees should see only the applications they are authorized to access.

Requirements:

- Application cards.
- Search applications.
- Filter by category.
- Application availability indicator.
- Direct application access.
- Clear access-denied messages.

### 7.3 Admin Controls

Administrators should be able to:

- Add applications.
- Edit applications.
- Disable applications.
- Remove applications.
- Assign applications to roles.
- Assign applications to individual employees.
- Configure access permissions.
- Review application access history.

### 7.4 Authentication & Redirection

Implement SSO wherever supported.

For applications without SSO support, provide secure direct access.

Do not expose application credentials or automatically distribute shared passwords.

The application launcher must not bypass the authentication or authorization mechanisms of connected applications.

---

# 3. Additional Recommended Features

These features should be considered during V2 planning.

## 3.1 Global Search

Introduce a unified search system.

> Status 2026-11-09: slice 1 written (MEMORY 55): `/search` across people, projects, leads, documents, SOPs, sales invoices, quotations, vendor records and incidents, each through its module's own access filter. No ranking, full-text index or type-ahead. Not built or run against a database.

Search across:

- Employees.
- Projects.
- Leads.
- Documents.
- SOPs.
- Invoices.
- Quotations.
- Incidents.

Results must respect user permissions.

## 3.2 Notification Center

> Status 2026-11-09: in-app slice written (MEMORY 56): filters, paging, per-item read state, and a computed "Coming up" card for holidays and invoice due dates. COMPLETED as written (MEMORY 63): document uploads, deployed releases and new GitHub releases now create stored notifications (so they also reach the existing email outbox); service outages were already covered by incident notifications. Discord is NOT built. Not built or run against a database.

Centralized notifications for:

- New lead assignments.
- Project updates.
- Employee document uploads.
- Pending approvals.
- Upcoming holidays.
- Invoice due dates.
- Service outages.
- Incident updates.
- New releases.

Support in-app notifications first, followed by email and optional Discord integration.

## 3.3 Activity Audit Logs

> Status 2026-11-09: viewer written (MEMORY 57): `/admin/audit`, admin only, read-only, field names never values. Missing audit WRITES (project membership, role changes beyond departments, some invoice edits) are not added. Not built or run against a database.

Track important actions:

- Employee creation and updates.
- Role changes.
- Project membership changes.
- Lead ownership changes.
- Document access and changes.
- Invoice modifications.
- Application permission changes.
- Incident updates.

Audit records should identify the actor, action, affected resource and timestamp.

## 3.4 Role-Based Access Control

> Status 2026-11-09: written (MEMORY 59-62): one catalogue (`lib/permissions.ts`) and a read-only `/admin/access` page; every page, action and sidebar item now gates through `can(user, "key")`. Roles are derived, not stored; there is no Super Admin and no editable permission. Not built or run against a database.

Standardize permissions across the application.

Suggested roles:

- Super Admin
- Administrator
- HR
- Project Manager
- Finance
- Employee

Permissions should be granular and configurable.

## 3.5 Backup & Recovery

Introduce operational safeguards:

- Automated database backups.
- Backup retention policies.
- Backup verification.
- Recovery documentation.
- Application health checks.
- Error logging.

---

# 4. Technical & Architectural Requirements

All V2 development must follow these principles.

### Security

- Server-side authorization.
- Secure session handling.
- Input validation.
- CSRF protection.
- Secure file uploads.
- Audit logging.
- Secret management.
- Webhook signature verification where supported.
- Least-privilege application access.

### Performance

- Server-side pagination.
- Database query optimization.
- Efficient search.
- Lazy loading where appropriate.
- Avoid unnecessary API requests.
- Optimize document and dashboard loading.

### Maintainability

- Reusable UI components.
- Shared design tokens.
- Modular application architecture.
- Centralized validation.
- Consistent error handling.
- Database migrations.
- API documentation.

### Deployment

- Maintain existing V1 production stability.
- Develop V2 on a separate Git branch.
- Use development and production environments.
- Test database migrations.
- Build and test Docker images.
- Maintain rollback capability.
- Deploy incrementally.

---

# 5. Suggested Implementation Order

| Phase | Module | Priority |
|---|---|---|
| 1 | UI/UX, Loading & Dashboard | Critical |
| 2 | Employees, Projects & Leads | Critical |
| 3 | HR, Holidays & Documents | High |
| 4 | Invoices & Quotations | High |
| 5 | Uptime Kuma & Incidents | High |
| 6 | GitHub & Releases | Medium |
| 7 | Application Launcher | Critical |
| 8 | Global Search & Notifications | High |
| 9 | Audit Logs & RBAC Improvements | High |
| 10 | Backup & Recovery | High |

Phases can overlap where dependencies permit, but foundational access control and design-system work must happen first.

---

# 6. V2 Definition of Done

A feature is not complete simply because its page exists.

Every module must pass:

- Functional testing.
- Permission testing.
- Input validation.
- Error handling.
- Loading-state testing.
- Responsive UI testing.
- Database integrity testing.
- Security testing.
- Production build verification.

No broken links, dead buttons, misleading toggles or placeholder functionality should be accepted.

---

# 7. V2 Final Objective

EAKOS V2 should become the central operations platform for EAK PUSTAK.

Employees should be able to manage their work, access authorized applications, view documents and receive updates from one centralized interface.

Administrators should be able to control employees, projects, leads, business documents, application access and infrastructure operations without managing everything through separate disconnected interfaces.

**Core principle: One platform. Centralized operations. Controlled access. Clear visibility.**
Deliverables:
- Security review and access-control test suite.
- Backup and restore exercise.
- Monitoring and error reporting.
- Performance and accessibility review.
- User acceptance testing with representatives from each department.
- Admin/user documentation.
- Production rollout and rollback plan.

Acceptance:
- P0 acceptance criteria pass.
- Critical authorization defects are resolved.
- Restore procedure has been tested.
- Stakeholders sign off on workflows and data visibility.
- Known limitations are documented.

## Delivery discipline

- Ship one usable vertical slice at a time.
- Do not start all department modules in parallel.
- Every phase has a demo, tests and acceptance review.
- Do not mark a phase complete based only on frontend screens.
- Reprioritize based on real usage and operational pain, not feature count.
