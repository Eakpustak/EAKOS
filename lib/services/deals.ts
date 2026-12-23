import { db } from "../db";
import { canForecast, forecastText, parseForecast } from "../deal-forecast";
import { canAccessLead, canManageLead, type LeadViewer } from "../lead-stages";
import { todayStr } from "../tasks";
import { ServiceError } from "./errors";

/** The deal's expected value and close date (lib/deal-forecast.ts). Same contract as lib/services/tasks.ts. */
export async function setDealForecast(actor: LeadViewer, leadId: string, input: { value: string; currency: string; expectedCloseOn: string }): Promise<void> {
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead || !canAccessLead(actor, lead)) throw new ServiceError("NOT_FOUND", "That deal does not exist, or you cannot open it.");
  if (!canManageLead(actor, lead)) throw new ServiceError("FORBIDDEN", "Only the deal's owner or the Sales head can change this.");
  if (!canForecast(lead)) throw new ServiceError("INVALID", "The forecast can change only until the deal is won or closed.");
  const r = parseForecast(input, todayStr(), lead.expectedCloseOn);
  if (!r.ok) throw new ServiceError("INVALID", r.message, r.field);
  try {
    await db.$transaction(async (tx) => {
      const done = await tx.lead.updateMany({ where: { id: lead.id, stage: lead.stage, ownerId: lead.ownerId }, data: { ...r.value, lastActivityAt: new Date() } });
      if (done.count !== 1) throw new ServiceError("STALE", "This deal changed since you opened it. Review it and try again.");
      await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: actor.id, type: "NOTE", summary: forecastText(r.value) } });
      // The amount stays out of the audit log: its readers may not open the lead.
      await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "lead.forecast", resourceType: "lead", resourceId: lead.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    console.error("setDealForecast failed", e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}
