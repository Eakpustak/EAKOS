import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GitBranch } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Alert, EmptyState, Field, PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";

import { visibleProjectWhere } from "@/lib/projects";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { registerRepo } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Repositories" };
type SP = Record<string, string | string[] | undefined>;

export default async function Repositories({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  if (!can(user, "tech.repos.read")) redirect("/");
  const manage = can(user, "tech.repos.manage");
  const configured = !!process.env.GITHUB_WEBHOOK_SECRET;
  const repos = await db.githubRepo.findMany({
    orderBy: { fullName: "asc" }, take: 300,
    select: { id: true, fullName: true, active: true, isPrivate: true, lastEventAt: true, projectId: true, _count: { select: { releases: true } } },
  });
  // A project's name is shown only to people who may open that project.
  const ids = repos.map((r) => r.projectId).filter((x): x is string => !!x);
  const visible = ids.length ? await db.project.findMany({ where: { AND: [visibleProjectWhere(user), { id: { in: ids } }] }, select: { id: true, name: true } }) : [];
  const names = new Map(visible.map((p) => [p.id, p.name]));
  return (
    <Shell>
      <PageHeader title="Repositories" description="A read-only mirror of GitHub activity for the repositories you register. EAKOS holds no GitHub credential and never calls GitHub: events arrive through a webhook." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {!configured && <Alert kind="info">The webhook is switched off until GITHUB_WEBHOOK_SECRET (16 or more characters) is set in the server environment.</Alert>}
      {manage && (
        <form action={registerRepo} className="panel form-narrow">
          <Field id="repo" label="Repository" required hint="owner/name or the github.com address, for example acme/website."><input id="repo" name="repo" type="text" required maxLength={140} /></Field>
          <div className="btn-row"><SubmitButton pendingLabel="Registering…">Register repository</SubmitButton></div>
        </form>
      )}
      <div className="table-wrap" style={{ marginTop: "1rem" }}>
        {repos.length === 0 ? (
          <EmptyState icon={GitBranch} title="No repositories registered">{manage ? "Register a repository above, then add the webhook in GitHub (JSON; events Releases, Pushes, Deployment statuses)." : "The Technology head registers repositories."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Repository</th><th>Project</th><th>Releases</th><th>Last event</th><th>Status</th></tr></thead>
              <tbody>
                {repos.map((r) => (
                  <tr key={r.id}>
                    <td className="primary"><Link className="row-link" href={`/repositories/${r.id}`}>{r.fullName}</Link>{r.isPrivate && <span className="sub-line">Private</span>}</td>
                    <td data-label="Project">{r.projectId ? names.get(r.projectId) ?? <span className="muted">Linked</span> : "—"}</td>
                    <td data-label="Releases" className="num">{r._count.releases}</td>
                    <td data-label="Last event" className="num">{r.lastEventAt ? fmtDateTime(r.lastEventAt) : "None yet"}</td>
                    <td data-label="Status">{r.active ? <span className="badge ok">Recording</span> : <span className="badge off">Off</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  );
}
