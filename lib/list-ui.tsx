import Link from "next/link";

/** Build "/path?a=1&b=2" from the non-empty params. Pure, so the list pages share one way to keep filters in the URL. */
export function listHref(base: string, params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && String(v) !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

/** First value of a query parameter, trimmed and capped (search params can be arrays or absurdly long). */
export function param(v: string | string[] | undefined, max = 100): string {
  const s = Array.isArray(v) ? v[0] : v;
  return (s ?? "").trim().slice(0, max);
}

/** Page number from the query string: whole number >= 1. */
export function pageParam(v: string | string[] | undefined): number {
  const n = Number(param(v, 6));
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function Segmented({ label, items }: { label: string; items: { label: string; href: string; active: boolean; count?: number }[] }) {
  return (
    <nav className="segmented" aria-label={label}>
      {items.map((i) => (
        <Link key={i.label} href={i.href} aria-current={i.active ? "true" : undefined}>{i.label}{i.count !== undefined ? ` (${i.count})` : ""}</Link>
      ))}
    </nav>
  );
}

/** "Showing 1-25 of 90" with Previous / Next links. Renders nothing for an empty list. */
export function Pager({ page, total, pageSize, href }: { page: number; total: number; pageSize: number; href: (p: number) => string }) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="table-foot">
      <span>Showing {from}–{to} of {total}</span>
      {pages > 1 && (
        <span className="pager">
          {page > 1 ? <Link className="btn quiet sm" href={href(page - 1)}>Previous</Link> : <span className="btn quiet sm" aria-disabled="true" style={{ opacity: 0.5 }}>Previous</span>}
          <span>Page {page} of {pages}</span>
          {page < pages ? <Link className="btn quiet sm" href={href(page + 1)}>Next</Link> : <span className="btn quiet sm" aria-disabled="true" style={{ opacity: 0.5 }}>Next</span>}
        </span>
      )}
    </div>
  );
}
