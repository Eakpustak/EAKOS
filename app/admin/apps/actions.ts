"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_APPS, MAX_GRANTS_PER_APP, canonicalCategory, grantLabel, validateApp, validateGrant } from "@/lib/launcher";

const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Redirect with a message. Never call inside try/catch (redirect throws). `keep` re-fills the form after an error. */
function go(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ ...(keep ?? {}), [kind]: msg }).toString()}`);
}

/** Values echoed back into the address bar after an error. An address that may hold a token is never echoed. */
function echo(f: FormData): Record<string, string> {
  const url = g(f, "url");
  const out: Record<string, string> = {};
  for (const k of ["name", "description", "icon", "category", "audience", "monitorId"]) out[k] = g(f, k).slice(0, 300);
  if (!/[?#@]/.test(url)) out.url = url.slice(0, 300);
  return out;
}

const input = (f: FormData) => ({ name: g(f, "name"), url: g(f, "url"), description: g(f, "description"), icon: g(f, "icon"), category: g(f, "category"), audience: g(f, "audience") });

async function categoryFor(raw: string) {
  const rows = await db.launcherApp.findMany({ distinct: ["category"], select: { category: true }, take: MAX_APPS });
  return canonicalCategory(raw, rows.map((r) => r.category));
}

async function monitorOrNull(id: string): Promise<string | null | undefined> {
  if (!id) return null;
  const m = await db.monitor.findUnique({ where: { id }, select: { id: true } });
  return m ? m.id : undefined; // undefined: asked for a monitor that does not exist
}

export async function createApp(formData: FormData) {
  const admin = await requireAdmin();
  const keep = echo(formData);
  const v = validateApp(input(formData));
  if (!v.ok) go("/admin/apps/new", "error", v.error, keep);
  const ok = v as Extract<typeof v, { ok: true }>;
  const monitorId = await monitorOrNull(g(formData, "monitorId"));
  if (monitorId === undefined) go("/admin/apps/new", "error", "That monitor no longer exists. Reload the page.", keep);
  if ((await db.launcherApp.count()) >= MAX_APPS) go("/admin/apps/new", "error", `The launcher holds at most ${MAX_APPS} applications. Remove one first.`, keep);
  const category = await categoryFor(ok.category);
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const a = await tx.launcherApp.create({
        data: { name: ok.name, nameKey: ok.nameKey, url: ok.url, description: ok.description, icon: ok.icon, category, everyone: ok.everyone, monitorId, createdById: admin.id },
        select: { id: true },
      });
      await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "launcher_app.create", resourceType: "launcher_app", resourceId: a.id, outcome: "success", metadata: { name: ok.name, everyone: ok.everyone } } });
      return a.id;
    });
  } catch (e) {
    if (isUnique(e)) go("/admin/apps/new", "error", `An application called "${ok.name}" is already registered.`, keep);
    console.error("createApp failed", e);
    go("/admin/apps/new", "error", "The application could not be saved. Nothing was changed.", keep);
  }
  revalidatePath("/admin/apps");
  revalidatePath("/apps");
  go(`/admin/apps/${id!}`, "ok", ok.everyone ? "Added. It is open to every employee." : "Added. Nobody can open it until you add an access rule below.");
}

export async function updateApp(formData: FormData) {
  const admin = await requireAdmin();
  const id = g(formData, "id");
  const path = `/admin/apps/${encodeURIComponent(id)}`;
  const cur = await db.launcherApp.findUnique({ where: { id } });
  if (!cur) go("/admin/apps", "error", "That application no longer exists.");
  const v = validateApp(input(formData));
  if (!v.ok) go(path, "error", v.error, echo(formData));
  const ok = v as Extract<typeof v, { ok: true }>;
  const monitorId = await monitorOrNull(g(formData, "monitorId"));
  if (monitorId === undefined) go(path, "error", "That monitor no longer exists. Reload the page.", echo(formData));
  const category = await categoryFor(ok.category);
  const next = { name: ok.name, url: ok.url, description: ok.description, icon: ok.icon, category, everyone: ok.everyone, monitorId };
  const before = cur! as unknown as Record<string, unknown>;
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => before[k] !== next[k]);
  if (changed.length === 0) go(path, "ok", "Nothing changed.");
  try {
    await db.$transaction([
      db.launcherApp.update({ where: { id }, data: { ...next, nameKey: ok.nameKey } }),
      // Field names only: an address is not repeated in the audit log.
      db.auditEvent.create({ data: { actorUserId: admin.id, action: "launcher_app.update", resourceType: "launcher_app", resourceId: id, outcome: "success", metadata: { name: ok.name, changed } } }),
    ]);
  } catch (e) {
    if (isUnique(e)) go(path, "error", `An application called "${ok.name}" is already registered.`, echo(formData));
    console.error("updateApp failed", e);
    go(path, "error", "The application could not be saved. Nothing was changed.", echo(formData));
  }
  revalidatePath("/admin/apps");
  revalidatePath("/apps");
  go(path, "ok", "Saved.");
}

export async function setAppStatus(formData: FormData) {
  const admin = await requireAdmin();
  const id = g(formData, "id");
  const status = g(formData, "status") === "ENABLED" ? "ENABLED" : "DISABLED";
  const path = g(formData, "from") === "list" ? "/admin/apps" : `/admin/apps/${encodeURIComponent(id)}`;
  const cur = await db.launcherApp.findUnique({ where: { id }, select: { name: true, status: true } });
  if (!cur) go("/admin/apps", "error", "That application no longer exists.");
  if (cur!.status === status) go(path, "ok", "Nothing changed.");
  try {
    await db.$transaction([
      db.launcherApp.update({ where: { id }, data: { status } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: status === "ENABLED" ? "launcher_app.enable" : "launcher_app.disable", resourceType: "launcher_app", resourceId: id, outcome: "success", metadata: { name: cur!.name } } }),
    ]);
  } catch (e) {
    console.error("setAppStatus failed", e);
    go(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/admin/apps");
  revalidatePath("/apps");
  go(path, "ok", status === "ENABLED" ? `"${cur!.name}" is turned on again.` : `"${cur!.name}" is turned off. Nobody can open it; its rules are kept.`);
}

/** Removes the registry entry and its rules. Access history stays, with the application's name. */
export async function deleteApp(formData: FormData) {
  const admin = await requireAdmin();
  const id = g(formData, "id");
  const cur = await db.launcherApp.findUnique({ where: { id }, select: { name: true } });
  if (!cur) go("/admin/apps", "error", "That application no longer exists.");
  try {
    await db.$transaction([
      db.launcherApp.delete({ where: { id } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: "launcher_app.delete", resourceType: "launcher_app", resourceId: id, outcome: "success", metadata: { name: cur!.name } } }),
    ]);
  } catch (e) {
    console.error("deleteApp failed", e);
    go(`/admin/apps/${encodeURIComponent(id)}`, "error", "The application could not be removed. Nothing was changed.");
  }
  revalidatePath("/admin/apps");
  revalidatePath("/apps");
  go("/admin/apps", "ok", `"${cur!.name}" was removed. Its access history is kept.`);
}

export async function addGrant(formData: FormData) {
  const admin = await requireAdmin();
  const appId = g(formData, "appId");
  const path = `/admin/apps/${encodeURIComponent(appId)}`;
  const app = await db.launcherApp.findUnique({ where: { id: appId }, select: { id: true, name: true } });
  if (!app) go("/admin/apps", "error", "That application no longer exists.");
  const v = validateGrant({ kind: g(formData, "kind"), departmentId: g(formData, "departmentId"), userId: g(formData, "userId") });
  if (!v.ok) go(path, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  // Ids come from the browser: check them on the server (RULES 2.5).
  const dept = ok.departmentId ? await db.department.findUnique({ where: { id: ok.departmentId }, select: { id: true, name: true } }) : null;
  const person = ok.userId ? await db.user.findFirst({ where: { id: ok.userId, status: "ACTIVE" }, select: { id: true, displayName: true } }) : null;
  if (ok.departmentId && !dept) go(path, "error", "That department no longer exists. Reload the page.");
  if (ok.userId && !person) go(path, "error", "That person is not an active employee. Reload the page.");
  if ((await db.launcherGrant.count({ where: { appId } })) >= MAX_GRANTS_PER_APP) go(path, "error", `An application can have at most ${MAX_GRANTS_PER_APP} rules.`);
  const label = grantLabel({ kind: ok.kind, department: dept, user: person });
  try {
    await db.$transaction([
      db.launcherGrant.create({ data: { appId, kind: ok.kind, departmentId: dept?.id ?? null, userId: person?.id ?? null } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: "launcher_grant.add", resourceType: "launcher_app", resourceId: appId, outcome: "success", metadata: { name: app!.name, kind: ok.kind, target: label } } }),
    ]);
  } catch (e) {
    if (isUnique(e)) go(path, "error", `"${label}" already has access.`);
    console.error("addGrant failed", e);
    go(path, "error", "The rule could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  revalidatePath("/apps");
  go(path, "ok", `"${label}" can now open ${app!.name}.`);
}

export async function removeGrant(formData: FormData) {
  const admin = await requireAdmin();
  const appId = g(formData, "appId");
  const grantId = g(formData, "grantId");
  const path = `/admin/apps/${encodeURIComponent(appId)}`;
  const grant = await db.launcherGrant.findFirst({ where: { id: grantId, appId }, select: { id: true, kind: true, department: { select: { name: true } }, user: { select: { displayName: true } }, app: { select: { name: true } } } });
  if (!grant) go(path, "error", "That rule no longer exists.");
  const label = grantLabel(grant!);
  try {
    await db.$transaction([
      db.launcherGrant.delete({ where: { id: grant!.id } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: "launcher_grant.remove", resourceType: "launcher_app", resourceId: appId, outcome: "success", metadata: { name: grant!.app.name, kind: grant!.kind, target: label } } }),
    ]);
  } catch (e) {
    console.error("removeGrant failed", e);
    go(path, "error", "The rule could not be removed. Nothing was changed.");
  }
  revalidatePath(path);
  revalidatePath("/apps");
  go(path, "ok", `"${label}" no longer has access through that rule.`);
}
