import { db } from "./db";
import { PAUSED_KEY, POINTER_KEY, fixedKey, parsePaused } from "./enquiry-assign";
import { ENQUIRY_SOURCE } from "./enquiry";
import { SALES_SLUG } from "./lead-stages";

/** Active Sales members and the saved rules, for the settings page and its action. Throws if the read fails (no silent defaults). */
export async function loadIntakeRules() {
  const [rows, settings] = await Promise.all([
    db.departmentMembership.findMany({
      where: { department: { slug: SALES_SLUG }, user: { status: "ACTIVE" } },
      select: { type: true, user: { select: { id: true, displayName: true } } },
    }),
    db.appSetting.findMany({ where: { key: { in: [PAUSED_KEY, POINTER_KEY, fixedKey(ENQUIRY_SOURCE)] } }, select: { key: true, value: true } }),
  ]);
  const val = (k: string) => settings.find((s) => s.key === k)?.value ?? null;
  const members = rows.map((r) => ({ id: r.user.id, name: r.user.displayName, isHead: r.type === "HEAD" })).sort((a, b) => a.id.localeCompare(b.id));
  return { members, pausedIds: parsePaused(val(PAUSED_KEY)), fixedOwnerId: val(fixedKey(ENQUIRY_SOURCE)) || null, pointer: val(POINTER_KEY) };
}
