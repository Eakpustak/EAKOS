import Link from "next/link";
import { Search as SearchIcon } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import {
  GROUP_LABEL, GROUP_PAGE_SIZE, MAX_QUERY, MIN_QUERY, PREVIEW_SIZE, allowedGroups, countLabel, groupHref, isSearchGroup, parseSearchQuery,
  type SearchGroup, type SearchHit,
} from "@/lib/search";
import { searchGroup } from "@/lib/search-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Search" };
type SP = Record<string, string | string[] | undefined>;

export default async function Search(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const { q, state } = parseSearchQuery(searchParams.q);
  const allowed = allowedGroups(user);
  // `in` narrows to one group, and only a group this person may search counts; anything else falls back to the overview.
  const inRaw = param(searchParams.in, 30);
  const only: SearchGroup | null = isSearchGroup(inRaw) && allowed.includes(inRaw) ? inRaw : null;
  const page = only ? pageParam(searchParams.page) : 1;

  let results: { group: SearchGroup; total: number; hits: SearchHit[] }[] = [];
  if (state === "ok") {
    const groups = only ? [only] : allowed;
    results = await Promise.all(groups.map(async (group) => {
      const r = await searchGroup(group, user, q, only ? (page - 1) * GROUP_PAGE_SIZE : 0, only ? GROUP_PAGE_SIZE : PREVIEW_SIZE);
      return { group, ...r };
    }));
  }
  const shown = results.filter((r) => r.total > 0);
  const totalHits = results.reduce((n, r) => n + r.total, 0);

  return (
    <Shell>
      <PageHeader title="Search" description="Finds deals (by client, deal number, project or invoice number), people, projects, decisions, documents, invoices, quotations and incidents. You only see results you are allowed to open." />
      <form className="filters card" method="get" action="/search" role="search">
        <Field id="q" label="Search for"><input id="q" name="q" type="search" defaultValue={q} maxLength={MAX_QUERY} minLength={MIN_QUERY} placeholder="Name, number, title or company" autoFocus={state === "empty"} /></Field>
        <div className="btn-row"><SubmitButton className="btn">Search</SubmitButton>{q && <Link className="btn quiet" href="/search">Clear</Link>}</div>
      </form>

      {state === "empty" && <EmptyState icon={SearchIcon} title="Search the workspace">Type at least {MIN_QUERY} characters. Results are limited to what your role and departments can open.</EmptyState>}
      {state === "too-short" && <EmptyState icon={SearchIcon} title="Type a little more">Search needs at least {MIN_QUERY} characters.</EmptyState>}
      {state === "ok" && totalHits === 0 && <EmptyState icon={SearchIcon} title="No results">Nothing you can open matches “{q}”. Try a different spelling or fewer words.</EmptyState>}

      {shown.map(({ group, total, hits }) => (
        <section key={group} className="card mb-4" aria-labelledby={`g-${group}`}>
          <div className="card-head">
            <h2 id={`g-${group}`}>{GROUP_LABEL[group]}</h2>
            <span className="muted">{countLabel(total)}</span>
          </div>
          <ul className="list">
            {hits.map((h) => (
              <li key={h.id}>
                <div className="grow">
                  <Link href={h.href}>{h.title}</Link>
                  {h.detail && <span className="sub-line muted">{h.detail}</span>}
                </div>
              </li>
            ))}
          </ul>
          {!only && total > hits.length && (
            <div className="table-foot"><Link className="btn quiet sm" href={groupHref(group, q)}>See all {total} in {GROUP_LABEL[group].toLowerCase()}</Link></div>
          )}
        </section>
      ))}
      {only && state === "ok" && (
        <>
          <Pager page={page} total={results[0]?.total ?? 0} pageSize={GROUP_PAGE_SIZE} href={(p) => listHref("/search", { q, in: only, page: p > 1 ? p : null })} />
          <p><Link className="btn quiet sm" href={listHref("/search", { q })}>Back to all results</Link></p>
        </>
      )}
    </Shell>
  );
}
