import Link from "next/link";
import { redirect } from "next/navigation";
import { GitBranch } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { appBaseUrl } from "@/lib/mail";
import { visibleProjectWhere } from "@/lib/projects";
import { canManageRepos, canViewRepos } from "@/lib/github";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { fmtDateTime } from "@/lib/tasks";
import { SubmitButton } from "@/lib/submit-button";
import { registerRepo } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Repositories" };

export default async function Repositories({ searchParams }: { searchParams: { error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!canViewRepos(user)) redirect("/");
  const manage = canManageRepos(user);
  const repos = await db.githubRepo.findMany({
    take: 300, orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, active: true, isPrivate: true, description: true, lastEventAt: true, projectId: true, releases: { take: 1, orderBy: { publishedAt: "desc" }, select: { tag: true, publishedAt: true } } },
  });
  // A project name is shown only to people who may see that project.
  const ids = [...new Set(repos.map((r) => r.projectId).filter((x): x is string => !!x))];
  const visible = ids.length ? await db.project.findMany({ where: { AND: [visibleProjectWhere(user), { id: { in: ids } }] }, select: { id: true, name: true } }) : [];
  const projectName = new Map(visible.map((p) => [p.id, p.name]));
  const endpoint = `${appBaseUrl() || "https://your-domain"}/api/github/webhook`;
  const secretSet = (process.env.GITHUB_WEBHOOK_SECRET ?? "").length >= 16;

  return (
    <Shell>
      <PageHeader title="Repositories" description="GitHub repositories and what GitHub reported about them. GitHub stays the source of truth; nothing here changes it." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {repos.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={GitBranch} title="No repositories yet">{manage ? "Register a repository below, then add the webhook in GitHub." : "The Technology head registers repositories."}</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Repository</th><th>Project</th><th>Latest release</th><th>Last event</th><th>State</th></tr></thead>
            <tbody>
              {repos.map((r) => (
                <tr key={r.id}>
                  <td className="primary"><Link className="row-link" href={`/repositories/${r.id}`}>{r.fullName}</Link>{r.isPrivate && <span className="muted"> · private</span>}</td>
                  <td data-label="Project">{r.projectId ? (projectName.get(r.projectId) ?? "A project you cannot see") : "Not linked"}</td>
                  <td data-label="Latest release" className="num">{r.releases[0] ? `${r.releases[0].tag} · ${fmtDateTime(r.releases[0].publishedAt)}` : "—"}</td>
                  <td data-label="Last event" className="num">{r.lastEventAt ? fmtDateTime(r.lastEventAt) : "None yet"}</td>
                  <td data-label="State">{r.active ? "On" : "Switched off"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}

      {manage && (
        <>
          <section className="card" style={{ marginTop: "1.5rem" }} aria-labelledby="reg-h">
            <div className="card-head"><h2 id="reg-h">Register a repository</h2></div>
            <div className="card-body">
              <form action={registerRepo} className="action-block">
                <Field id="repo" label="Repository" required hint="owner/name, or a github.com link. Events from repositories that are not registered are ignored."><input id="repo" name="repo" maxLength={160} autoComplete="off" required /></Field>
                <SubmitButton>Register</SubmitButton>
              </form>
            </div>
          </section>
          <section className="card" style={{ marginTop: "1.5rem" }} aria-labelledby="setup-h">
            <div className="card-head"><h2 id="setup-h">Connect GitHub</h2></div>
            <div className="card-body">
              {!secretSet && <p className="hint"><b>Not active:</b> set <code>GITHUB_WEBHOOK_SECRET</code> (16 characters or more) in the server&apos;s <code>.env</code> and restart. Until then the address below refuses every call.</p>}
              <ol>
                <li>In GitHub open the repository (or the organisation) Settings, then Webhooks, then Add webhook.</li>
                <li>Payload URL: <code>{endpoint}</code></li>
                <li>Content type: <code>application/json</code>.</li>
                <li>Secret: the value of <code>GITHUB_WEBHOOK_SECRET</code>.</li>
                <li>Choose individual events: Releases, Pushes and Deployment statuses. Save; GitHub sends a ping that should show a green tick.</li>
              </ol>
              <p className="hint">EAKOS only receives events; it holds no GitHub password or token and never changes anything on GitHub. Release notes are kept as a short excerpt; the full text stays on GitHub.</p>
            </div>
          </section>
        </>
      )}
    </Shell>
  );
}
