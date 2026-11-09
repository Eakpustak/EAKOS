import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";
import { visibleProjectWhere } from "@/lib/projects";

import { GithubActivityList, GithubReleaseList } from "@/lib/github-ui";
import { SubmitButton } from "@/lib/submit-button";
import { updateRepo } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Repository" };

export default async function RepositoryDetail({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!can(user, "tech.repos.read")) redirect("/");
  const r = await db.githubRepo.findUnique({ where: { id: params.id } });
  if (!r) redirect("/repositories");
  const manage = can(user, "tech.repos.manage");
  const scope = visibleProjectWhere(user);
  const [releases, activity, project, projects] = await Promise.all([
    db.githubRelease.findMany({ where: { repoId: r.id }, orderBy: { publishedAt: "desc" }, take: 30, select: { id: true, tag: true, name: true, htmlUrl: true, prerelease: true, publishedAt: true } }),
    db.githubActivity.findMany({ where: { repoId: r.id }, orderBy: { occurredAt: "desc" }, take: 30, select: { id: true, kind: true, ref: true, sha: true, summary: true, actorLogin: true, environment: true, state: true, occurredAt: true } }),
    // A project's name is shown only to people who may see that project.
    r.projectId ? db.project.findFirst({ where: { AND: [scope, { id: r.projectId }] }, select: { id: true, name: true } }) : null,
    manage ? db.project.findMany({ where: scope, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }) : [],
  ]);
  // The linked project may be one the head cannot see; keep it selectable so saving other settings does not unlink it silently.
  const keep = manage && r.projectId && !projects.some((p) => p.id === r.projectId);

  return (
    <Shell>
      <PageHeader title={r.fullName} crumbs={[{ label: "Repositories", href: "/repositories" }, { label: r.fullName }]} description={r.description ?? undefined} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="rel-h">
            <div className="card-head"><h2 id="rel-h">Releases on GitHub</h2></div>
            <div className="card-body">
              <GithubReleaseList rows={releases} empty="No release received yet. Only releases published after the webhook was added appear here." />
              <p className="hint">Release notes and assets are on GitHub; follow a release to read them.</p>
            </div>
          </section>
          <section className="card" aria-labelledby="act-h">
            <div className="card-head"><h2 id="act-h">Recent activity</h2></div>
            <div className="card-body"><GithubActivityList rows={activity} repoUrl={r.htmlUrl} /></div>
          </section>
        </div>
        <aside className="stack" aria-label="Repository details and settings">
          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>On GitHub</dt><dd><a href={r.htmlUrl} target="_blank" rel="noopener noreferrer">Open repository</a></dd></div>
                <div><dt>Visibility</dt><dd>{r.isPrivate ? "Private" : "Public"}</dd></div>
                {r.defaultBranch && <div><dt>Default branch</dt><dd>{r.defaultBranch}</dd></div>}
                <div><dt>Project</dt><dd>{r.projectId ? (project ? <Link href={`/projects/${project.id}`}>{project.name}</Link> : "A project you cannot see") : "Not linked"}</dd></div>
                <div><dt>Last event</dt><dd className="num">{r.lastEventAt ? fmtDateTime(r.lastEventAt) : "None yet"}</dd></div>
                <div><dt>Events recorded</dt><dd>{r.active ? "Yes" : "No, switched off"}</dd></div>
              </dl>
            </div>
          </section>
          {manage && (
            <section className="card" aria-labelledby="set-h">
              <div className="card-head"><h2 id="set-h">Settings</h2></div>
              <div className="card-body">
                <form action={updateRepo} className="action-block">
                  <input type="hidden" name="id" value={r.id} />
                  <Field id="projectId" label="Project" hint="People who can open the project see this repository's releases on its page.">
                    <select id="projectId" name="projectId" defaultValue={r.projectId ?? ""}>
                      <option value="">Not linked</option>
                      {keep && <option value={r.projectId!}>(current project, not visible to you)</option>}
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </Field>
                  <Field id="active" label="Record events" required hint="Switch off for a repository that is archived. Existing history stays.">
                    <select id="active" name="active" defaultValue={r.active ? "yes" : "no"}><option value="yes">Yes</option><option value="no">No</option></select>
                  </Field>
                  <SubmitButton>Save settings</SubmitButton>
                </form>
              </div>
            </section>
          )}
        </aside>
      </div>
    </Shell>
  );
}
