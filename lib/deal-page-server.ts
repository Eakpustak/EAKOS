import { db } from "./db";
import { can } from "./permissions";
import { dealAccess, type DealAccess, type DealViewer } from "./deal-access";
import { canAccessHandover } from "./handovers";
import { canAccessProject } from "./projects";
import { canReadDealQuotation } from "./deal-links";
import { financialStatus, type FinancialStatus } from "./deal-finance";
import { buildStageBar, type StageBarInput } from "./deal-stage-bar";
import { currentProjectBlocker, type ProjectBlocker } from "./blockers";
import { isProjectOpen } from "./projects";

/**
 * V3 slice 2.2: everything the deal page shows, loaded for one viewer. Reads only. A deal that does not exist and a deal the viewer
 * may not open both return null, so the page answers them identically and ids cannot be probed (RULES: same response for missing and forbidden).
 *
 * Each section is filtered by the module behind it (lead, handover, project, quotation, invoice); `access` says which door opened.
 * No access decision is made anywhere else on the page except `canManageLead` / `canQuoteLead` / `canHandOverLead` for buttons,
 * and the server actions behind those buttons re-check.
 */
type Viewer = DealViewer & Parameters<typeof can>[0];

export async function loadDeal(viewer: Viewer, id: string) {
  const lead = await db.lead.findUnique({
    where: { id },
    include: {
      owner: { select: { id: true, displayName: true } },
      createdBy: { select: { displayName: true } },
      handovers: {
        orderBy: { createdAt: "desc" }, take: 20,
        select: {
          id: true, title: true, status: true, sentAt: true, senderId: true, receiverId: true, fromDepartmentId: true, toDepartmentId: true,
          sender: { select: { displayName: true } }, receiver: { select: { displayName: true } }, toDepartment: { select: { name: true } },
          project: {
            select: {
              id: true, name: true, status: true, ownerId: true, createdById: true, departmentId: true,
              owner: { select: { displayName: true } }, members: { select: { userId: true } },
              // V3 slice 4.3: only the newest blocker line decides, so one row is enough.
              events: {
                where: { type: { in: ["blocker", "blocker_cleared"] } }, orderBy: { createdAt: "desc" }, take: 1,
                select: { type: true, note: true, createdAt: true, actor: { select: { displayName: true } } },
              },
            },
          },
        },
      },
      quotations: { orderBy: { createdAt: "desc" }, take: 20, select: { id: true, number: true, status: true, currency: true, totalMinor: true } },
      invoices: {
        orderBy: { createdAt: "desc" }, take: 50,
        select: { id: true, number: true, status: true, currency: true, totalMinor: true, paidMinor: true, issueDate: true, dueDate: true },
      },
    },
  });
  if (!lead) return null;

  const viewerCanReadFinance = can(viewer, "finance.records.read");
  const projectsAll = lead.handovers.flatMap((h) => (h.project ? [h.project] : []));
  const access = dealAccess(
    viewer,
    { lead, handovers: lead.handovers, projects: projectsAll, invoiceCount: lead.invoices.length },
    viewerCanReadFinance,
  );
  if (!access.any) return null;

  // Each list is cut down to what this viewer could already open through its own module.
  const handovers = lead.handovers.filter((h) => canAccessHandover(viewer, h));
  const projects = projectsAll.filter((p) => canAccessProject(viewer, p));
  const quotations = viewerCanReadFinance || canReadDealQuotation(viewer, lead) ? lead.quotations : [];
  const invoices = viewerCanReadFinance ? lead.invoices : [];
  const financial: FinancialStatus | null = viewerCanReadFinance ? financialStatus(invoices) : null;

  const barInput: StageBarInput = {
    stage: lead.stage,
    heldFromStage: lead.heldFromStage,
    handoverAccepted: handovers.some((h) => h.status === "ACCEPTED"),
    projectStatus: projects[0]?.status ?? null,
    financial,
  };
  const bar = buildStageBar(barInput);

  // Whether the organisation name may be shown: the lead's own people and Finance already see the client by name. Someone who got in
  // only through a handover or project sees the handover's title instead (it is what the handover page already shows them).
  const nameVisible = access.lead || access.invoice;
  const title = nameVisible ? lead.organizationName : handovers[0]?.title ?? projects[0]?.name ?? "Delivery";
  // Blockers are read from ALL the deal's projects, not only the ones the viewer may open: the delivery team writes this note for Sales
  // (docs/V3-Phases.md 4.3). Only people who already get the Delivery tab reach it. The project's name and link are given only if they may open it.
  const blockers: (ProjectBlocker & { projectId: string; projectName: string | null })[] = projectsAll.flatMap((p) => {
    if (!isProjectOpen(p.status)) return [];
    const b = currentProjectBlocker(p.events.map((e) => ({ type: e.type, note: e.note, createdAt: e.createdAt, actorName: e.actor.displayName })));
    return b ? [{ ...b, projectId: p.id, projectName: projects.some((x) => x.id === p.id) ? p.name : null }] : [];
  });
  const deliveryOwner = projects[0]?.owner.displayName ?? handovers.find((h) => h.status === "ACCEPTED")?.receiver.displayName ?? handovers[0]?.receiver.displayName ?? null;

  return { lead, access: access as DealAccess, title, deliveryOwner, handovers, projects, blockers, projectIds: projectsAll.map((p) => p.id), quotations, invoices, financial, bar, viewerCanReadFinance };
}

export type DealView = NonNullable<Awaited<ReturnType<typeof loadDeal>>>;
