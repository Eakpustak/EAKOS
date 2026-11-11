import { db } from "./db";
import { SLA_KEYS, resolveSla, type SlaResolved } from "./sla";

/**
 * V3 slice 4.1: the effective time limits (saved setting, then HANDOVER_ACK_HOURS for acknowledgement, then the built-in default).
 * One indexed read of at most three AppSetting rows. It throws if the read fails; callers that already isolate failures (Home blocks,
 * My Work sources) catch it there, and a page lets its error boundary show. It never falls back silently to defaults on a failed read,
 * because a threshold that quietly changes would mislabel work as on time (RULES 5: no false success).
 */
export async function loadSla(): Promise<SlaResolved> {
  const rows = await db.appSetting.findMany({ where: { key: { in: SLA_KEYS } }, select: { key: true, value: true } });
  return resolveSla(rows, process.env.HANDOVER_ACK_HOURS);
}
