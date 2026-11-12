import { db } from "./db";
import { OPEN_STAGES } from "./lead-stages";
import { conversionBySource, stalledByStage, stalledCutoff } from "./pipeline-insights";

/**
 * V3 slice 5.3: the management view's numbers. Company-wide aggregates, which is safe only because NOTHING identifying is selected:
 * stage, source and timestamps. Do not add a name, organisation, contact, owner, title or reason here without a new decision
 * (RULES 1.9, 2.7; a test fails if one appears). The caller must have checked `can(user, "sales.pipeline.read")` first.
 * Throws if a read fails: a figure that quietly reads as 0 would be worse than an error page.
 */
export async function loadPipelineInsights(now: Date, dealStageDays: number) {
  const cutoff = stalledCutoff(now, dealStageDays);
  const [stalledGroups, sourceGroups, projectStarts] = await Promise.all([
    db.lead.groupBy({ by: ["stage"], where: { stage: { in: OPEN_STAGES }, lastActivityAt: { lte: cutoff } }, _count: { _all: true } }),
    db.lead.groupBy({ by: ["source", "stage"], _count: { _all: true } }),
    db.project.findMany({
      where: { handover: { is: { leadId: { not: null } } } },
      select: { createdAt: true, handover: { select: { leadId: true, lead: { select: { createdAt: true, source: true } } } } },
    }),
  ]);
  const stalled = stalledByStage(stalledGroups.map((g) => ({ stage: g.stage as string, count: g._count._all })));
  const starts = projectStarts.flatMap((p) => {
    const h = p.handover;
    return h?.leadId && h.lead ? [{ leadId: h.leadId, source: h.lead.source, dealCreatedAt: h.lead.createdAt, projectCreatedAt: p.createdAt }] : [];
  });
  const sources = conversionBySource(sourceGroups.map((g) => ({ source: g.source, stage: g.stage as string, count: g._count._all })), starts);
  return { stalled, sources };
}
