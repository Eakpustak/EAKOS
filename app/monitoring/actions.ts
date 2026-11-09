"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { validateManage } from "@/lib/monitoring";

const g = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(id: string, kind: "error" | "ok", msg: string): never {
  redirect(`/monitoring/${encodeURIComponent(id)}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

export async function updateMonitor(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  if (!can(user, "tech.monitoring.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "monitor.write", resourceType: "monitor", resourceId: id || null, outcome: "denied" } });
    redirect("/");
  }
  const cur = await db.monitor.findUnique({ where: { id }, select: { id: true, severity: true, autoIncidents: true, assetId: true, projectId: true, departmentId: true } });
  if (!cur) redirect("/monitoring");
  const v = validateManage({ severity: g(formData, "severity"), auto: g(formData, "auto"), assetId: g(formData, "assetId"), projectId: g(formData, "projectId"), departmentId: g(formData, "departmentId") });
  if (!v.ok) back(cur!.id, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;

  // A link must point at something that exists; a stale form must not create a dangling reference.
  const [asset, project, department] = await Promise.all([
    ok.assetId ? db.techAsset.findUnique({ where: { id: ok.assetId }, select: { id: true } }) : null,
    ok.projectId ? db.project.findUnique({ where: { id: ok.projectId }, select: { id: true } }) : null,
    ok.departmentId ? db.department.findUnique({ where: { id: ok.departmentId }, select: { id: true } }) : null,
  ]);
  if (ok.assetId && !asset) back(cur!.id, "error", "That asset no longer exists. Reload the page.");
  if (ok.projectId && !project) back(cur!.id, "error", "That project no longer exists. Reload the page.");
  if (ok.departmentId && !department) back(cur!.id, "error", "That department no longer exists. Reload the page.");

  const changed = [
    cur!.severity !== ok.severity && "severity", cur!.autoIncidents !== ok.autoIncidents && "autoIncidents",
    cur!.assetId !== ok.assetId && "asset", cur!.projectId !== ok.projectId && "project", cur!.departmentId !== ok.departmentId && "department",
  ].filter(Boolean) as string[];
  if (changed.length === 0) back(cur!.id, "ok", "Nothing changed.");

  try {
    await db.$transaction(async (tx) => {
      await tx.monitor.update({ where: { id: cur!.id }, data: { severity: ok.severity, autoIncidents: ok.autoIncidents, assetId: ok.assetId, projectId: ok.projectId, departmentId: ok.departmentId } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "monitor.update", resourceType: "monitor", resourceId: cur!.id, outcome: "success", metadata: { changed } } });
    });
  } catch (e) {
    console.error("updateMonitor failed", e);
    back(cur!.id, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/monitoring");
  back(cur!.id, "ok", "Saved. Incidents opened from now on use these settings.");
}
