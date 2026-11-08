import Link from "next/link";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { EmptyState, PageHeader, Person } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { PAGE_SIZE, canSeeInactive, directoryWhere, parseFilters } from "@/lib/employees";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

type SP = { q?: string; dept?: string; status?: string; page?: string };

export default async function Directory({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const f = parseFilters(searchParams, user);
  const where = directoryWhere(f);
  const [people, total, departments] = await Promise.all([
    // Only directory-safe fields are selected: no hashes, no notification settings, no role.
    db.user.findMany({
      where, orderBy: [{ displayName: "asc" }, { id: "asc" }], skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: {
        id: true, displayName: true, email: true, designation: true, joinedOn: true, status: true,
        memberships: { select: { department: { select: { name: true } }, type: true } },
      },
    }),
    db.user.count({ where }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (f.page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, f.page * PAGE_SIZE);
  const filtered = !!f.q || !!f.dept || f.status !== "ACTIVE";
  const showStatus = canSeeInactive(user);
  const qs = (page: number) => {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.dept) p.set("dept", f.dept);
    if (f.status !== "ACTIVE") p.set("status", f.status);
    if (page > 1) p.set("page", String(page));
    const s = p.toString();
    return s ? `/directory?${s}` : "/directory";
  };

  return (
    <Shell>
      <PageHeader title="Directory" description="Find people by name, email or designation, and see which departments they belong to." />
      <form method="get" className="panel filters" aria-label="Search the directory">
        <div className="field" style={{ maxWidth: "22rem", flex: "2 1 14rem" }}>
          <label htmlFor="q">Search</label>
          <input id="q" name="q" type="search" maxLength={100} defaultValue={f.q} placeholder="Name, email or designation" />
        </div>
        <div className="field"><label htmlFor="dept">Department</label>
          <select id="dept" name="dept" defaultValue={f.dept}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></div>
        {showStatus && (
          <div className="field"><label htmlFor="status">Status</label>
            <select id="status" name="status" defaultValue={f.status}>
              <option value="ACTIVE">Active</option>
              <option value="DEACTIVATED">Deactivated</option>
              <option value="ALL">All</option>
            </select></div>
        )}
        <div className="btn-row">
          <SubmitButton>Search</SubmitButton>
          {filtered && <Link className="btn ghost" href="/directory">Clear</Link>}
        </div>
      </form>
      <div className="table-wrap">
        {people.length === 0 ? (
          <EmptyState icon={Users} title={filtered ? "No one matches" : "No people yet"}>{filtered ? "Try a different search or clear the filters." : undefined}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Name</th><th>Designation</th><th>Departments</th><th>Joined</th></tr></thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id}>
                    <td className="primary">
                      <Link href={`/directory/${encodeURIComponent(p.id)}`} style={{ textDecoration: "none", color: "inherit" }}>
                        <Person name={p.displayName} sub={p.email} />
                      </Link>
                      {p.status !== "ACTIVE" && <span className="badge off" style={{ marginLeft: ".5rem" }}>Deactivated</span>}
                    </td>
                    <td data-label="Designation">{p.designation ?? <span className="muted">—</span>}</td>
                    <td data-label="Departments">
                      <span>
                        {p.memberships.length === 0 ? "—" : p.memberships.map((m) => (
                          <span className="tag" key={m.department.name}>{m.department.name}{m.type === "HEAD" ? " · head" : ""}</span>
                        ))}
                      </span>
                    </td>
                    <td data-label="Joined">{p.joinedOn ? dateFmt.format(p.joinedOn) : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="table-foot">
          <span className="num">{total === 0 ? "0 people" : `Showing ${from}–${to} of ${total} ${total === 1 ? "person" : "people"}`}</span>
          {pages > 1 && (
            <nav className="pager" aria-label="Pagination">
              {f.page > 1 ? <Link className="btn quiet sm" href={qs(f.page - 1)}><ChevronLeft className="ic" aria-hidden="true" />Previous</Link> : null}
              <span className="num">Page {f.page} of {pages}</span>
              {f.page < pages ? <Link className="btn quiet sm" href={qs(f.page + 1)}>Next<ChevronRight className="ic" aria-hidden="true" /></Link> : null}
            </nav>
          )}
        </div>
      </div>
    </Shell>
  );
}
