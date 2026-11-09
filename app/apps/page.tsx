import { ExternalLink, LayoutGrid } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { categoriesOf, filterApps, isInsecureUrl, visibleApps } from "@/lib/launcher";
import { AppIcon, AvailabilityBadge } from "@/lib/launcher-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Applications" };

export default async function Applications({ searchParams }: { searchParams: { q?: string; category?: string; error?: string; ok?: string } }) {
  const user = await requireUser();
  // The same rule (canOpen) that the launch route applies decides what is listed, so a card never leads to a refusal.
  const all = await db.launcherApp.findMany({
    where: { status: "ENABLED" }, orderBy: [{ category: "asc" }, { name: "asc" }], take: 200,
    select: {
      id: true, name: true, url: true, description: true, icon: true, category: true, status: true, everyone: true,
      grants: { select: { kind: true, departmentId: true, userId: true } }, monitor: { select: { status: true } },
    },
  });
  const mine = visibleApps({ id: user.id, memberships: user.memberships }, all);
  const categories = categoriesOf(mine);
  const q = (searchParams.q ?? "").slice(0, 100);
  const category = categories.includes(searchParams.category ?? "") ? searchParams.category! : "";
  const shown = filterApps(mine, { q, category });
  const filtering = !!q || !!category;

  return (
    <Shell>
      <PageHeader title="Applications" description="The tools you have access to, in one place. Each opens in a new tab and asks you to sign in there as usual; this page never signs you in or shows a password." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {mine.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={LayoutGrid} title="No applications yet">No applications have been made available to you. If you need a tool, ask an administrator to give you access.</EmptyState></div>
      ) : (
        <>
          <form method="get" className="panel filters" role="search" aria-label="Search applications">
            <Field id="q" label="Search"><input id="q" name="q" type="search" defaultValue={q} maxLength={100} placeholder="Name or description" /></Field>
            <Field id="category" label="Category">
              <select id="category" name="category" defaultValue={category}>
                <option value="">All categories</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <div className="btn-row"><SubmitButton>Apply</SubmitButton>{filtering && <a className="quiet" href="/apps">Clear</a>}</div>
          </form>
          {shown.length === 0 ? (
            <div className="table-wrap"><EmptyState icon={LayoutGrid} title="No matches">None of your applications match that search.</EmptyState></div>
          ) : (
            <ul className="app-grid" aria-label={`${shown.length} ${shown.length === 1 ? "application" : "applications"}`}>
              {shown.map((a) => (
                <li key={a.id} className="app-card">
                  <div className="app-card-top">
                    <span className="app-ico"><AppIcon icon={a.icon} /></span>
                    <div className="app-title">
                      <h2>{a.name}</h2>
                      <span className="app-cat">{a.category}</span>
                    </div>
                  </div>
                  <p className="app-desc">{a.description ?? "No description."}</p>
                  <div className="app-foot">
                    <AvailabilityBadge monitor={a.monitor} />
                    {isInsecureUrl(a.url) && <span className="badge lv-in_progress" title="This address does not use HTTPS">Not encrypted</span>}
                    {/* A plain anchor: the browser must not prefetch it, because opening is recorded. */}
                    <a className="btn app-open" href={`/launch/${a.id}`} target="_blank" rel="noopener noreferrer">Open<ExternalLink className="ic" aria-hidden="true" /><span className="sr-only"> {a.name} in a new tab</span></a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Shell>
  );
}
