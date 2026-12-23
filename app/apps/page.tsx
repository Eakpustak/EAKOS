import Link from "next/link";
import { ExternalLink, LayoutGrid, Settings2 } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { can } from "@/lib/permissions";
import { displayHost, filterApps, groupByCategory } from "@/lib/app-links";

export const dynamic = "force-dynamic";
export const metadata = { title: "Applications" };
type SP = Record<string, string | string[] | undefined>;

/** Every signed-in person sees every application. Opening one is a plain link in a new tab; the application asks for its own sign-in. */
export default async function Applications(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const all = await db.appLink.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }], take: 500, select: { id: true, name: true, url: true, description: true, category: true } });
  const categories = [...new Set(all.map((a) => a.category))].sort((a, b) => a.localeCompare(b));
  const q = param(searchParams.q, 60);
  const category = categories.includes(param(searchParams.category, 40)) ? param(searchParams.category, 40) : "";
  const groups = groupByCategory(filterApps(all, q, category));
  const manager = can(user, "admin.apps.manage");
  return (
    <Shell>
      <PageHeader title="Applications" description="The tools the company uses, in one place. Each one opens in a new tab and asks for its own sign-in."
        actions={manager && <Link className="btn quiet" href="/apps/manage"><Settings2 className="ic" aria-hidden="true" />Manage list</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {all.length > 0 && (
        <form className="filters card" method="get" action="/apps">
          <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} maxLength={60} placeholder="Name or what it is for" /></Field>
          <Field id="category" label="Category"><select id="category" name="category" defaultValue={category}><option value="">All</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
          <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/apps">Clear</Link></div>
        </form>
      )}
      {groups.length === 0 ? (
        <EmptyState icon={LayoutGrid} title={all.length === 0 ? "No applications listed yet" : "Nothing matches"}
          action={manager && all.length === 0 ? <Link className="btn" href="/apps/manage">Add the first application</Link> : undefined}>
          {all.length === 0 ? (manager ? "Add the internal tools people need to reach." : "An administrator has not added any applications yet.") : "No application matches this search."}
        </EmptyState>
      ) : groups.map((g) => (
        <section key={g.category} aria-labelledby={`cat-${g.category}`} style={{ marginBottom: "1.5rem" }}>
          <h2 id={`cat-${g.category}`} style={{ fontSize: "1rem", margin: "0 0 .6rem" }}>{g.category}</h2>
          <div className="stats">
            {g.items.map((a) => (
              // A plain anchor on purpose: prefetching an external address would be pointless, and it must open in a new tab.
              <a key={a.id} className="stat" href={a.url} target="_blank" rel="noopener noreferrer">
                <span className="stat-top"><b style={{ color: "var(--text)" }}>{a.name}</b><ExternalLink className="ic" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></span>
                {a.description && <span className="stat-note" style={{ marginTop: ".5rem", fontSize: ".85rem", color: "var(--text-2)" }}>{a.description}</span>}
                <span className="stat-note">{displayHost(a.url)}</span>
              </a>
            ))}
          </div>
        </section>
      ))}
    </Shell>
  );
}
