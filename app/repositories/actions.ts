"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { parseRepoInput, repoUrl, validateLink } from "@/lib/github";

const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const isUnique = (e: unknown) => typeof e === "object" && !!e && "code" in e && (e as { code: unknown }).code === "P2002";

/** Redirect with a message. Never call inside try/catch (redirect throws). */
function go(path: string, kind: "error" | "ok", msg: string): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

export async function registerRepo(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "tech.repos.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "github-repo.write", resourceType: "github-repo", outcome: "denied" } });
    redirect("/");
  }
  const p = parseRepoInput(g(formData, "repo"));
  if (!p.ok) go("/repositories", "error", p.error);
  const ok = p as Extract<typeof p, { ok: true }>;
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const r = await tx.githubRepo.create({ data: { fullName: ok.fullName, fullNameKey: ok.key, htmlUrl: repoUrl(ok.fullName), registeredById: user.id }, select: { id: true } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "github-repo.register", resourceType: "github-repo", resourceId: r.id, outcome: "success" } });
      return r.id;
    });
  } catch (e) {
    if (isUnique(e)) go("/repositories", "error", "That repository is already registered.");
    console.error("registerRepo failed", e);
    go("/repositories", "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/repositories");
  go(`/repositories/${id!}`, "ok", "Registered. Events from GitHub for this repository are now recorded.");
}

export async function updateRepo(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  if (!can(user, "tech.repos.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "github-repo.write", resourceType: "github-repo", resourceId: id || null, outcome: "denied" } });
    redirect("/");
  }
  const cur = await db.githubRepo.findUnique({ where: { id }, select: { id: true, projectId: true, active: true } });
  if (!cur) redirect("/repositories");
  const path = `/repositories/${encodeURIComponent(cur!.id)}`;
  const v = validateLink({ projectId: g(formData, "projectId"), active: g(formData, "active") });
  if (!v.ok) go(path, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  if (ok.projectId && !(await db.project.findUnique({ where: { id: ok.projectId }, select: { id: true } }))) go(path, "error", "That project no longer exists. Reload the page.");
  const changed = [cur!.projectId !== ok.projectId && "project", cur!.active !== ok.active && "active"].filter(Boolean) as string[];
  if (changed.length === 0) go(path, "ok", "Nothing changed.");
  try {
    await db.$transaction(async (tx) => {
      await tx.githubRepo.update({ where: { id: cur!.id }, data: { projectId: ok.projectId, active: ok.active } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "github-repo.update", resourceType: "github-repo", resourceId: cur!.id, outcome: "success", metadata: { changed } } });
    });
  } catch (e) {
    console.error("updateRepo failed", e);
    go(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/repositories");
  go(path, "ok", "Saved.");
}
