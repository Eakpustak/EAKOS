import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { MISSING_ROLES, SCOPE_LABEL, STANDARD_ROLE_HELP, can, groupedByArea, standardRoles } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Access" };
type SP = Record<string, string | string[] | undefined>;

export default async function Access(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const wanted = param(searchParams.user, 64);
  const [people, target] = await Promise.all([
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, take: 500, select: { id: true, displayName: true } }),
    wanted
      ? db.user.findFirst({ where: { id: wanted, status: "ACTIVE" }, select: { id: true, displayName: true, systemRole: true, memberships: { select: { departmentId: true, type: true, department: { select: { name: true, slug: true } } } } } })
      : Promise.resolve(null),
  ]);
  const groups = groupedByArea();
  return (
    <Shell>
      <PageHeader title="Access" crumbs={[{ label: "Administration" }, { label: "Access" }]}
        description="Who may do what, in one place. Read-only: it shows the rules the application already enforces, and it changes nothing. Pick a person to see what their role and departments allow." />

      <form method="get" action="/admin/access" className="filters card" aria-label="Check a person">
        <Field id="user" label="Check a person">
          <select id="user" name="user" defaultValue={target?.id ?? ""}>
            <option value="">Nobody (show the rules only)</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        </Field>
        <div className="btn-row"><SubmitButton className="btn">Show</SubmitButton>{wanted && <Link className="btn quiet" href="/admin/access">Clear</Link>}</div>
      </form>

      {wanted && !target && <Alert kind="err">That person was not found, or is deactivated.</Alert>}

      {target && (
        <section className="card" aria-labelledby="who">
          <div className="card-head"><h2 id="who">{target.displayName}</h2></div>
          <div className="card-body">
            <dl className="props">
              <div><dt>Standard roles</dt><dd>{standardRoles(target).join(", ")}</dd></div>
              <div><dt>Departments</dt><dd>{target.memberships.length ? target.memberships.map((m) => `${m.department?.name ?? "Unknown"} (${m.type === "HEAD" ? "head" : "member"})`).join(", ") : "None"}</dd></div>
              <div><dt>System role</dt><dd>{target.systemRole === "ADMIN" ? "Administrator" : "Member"}</dd></div>
            </dl>
            <p className="muted">A tick means the role or departments allow it. Items that depend on a record (owner, assignee, project member) are decided on the record, so they carry no tick.</p>
          </div>
        </section>
      )}

      {groups.map((g) => (
        <section key={g.area} className="card" aria-label={g.label}>
          <div className="card-head"><h2>{g.label}</h2></div>
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr>{target && <th>Allowed</th>}<th>Permission</th><th>Who</th><th>Reach</th></tr></thead>
              <tbody>
                {g.items.map((p) => (
                  <tr key={p.key}>
                    {target && (
                      <td data-label="Allowed">
                        {p.check === null ? <span className="muted">Per record</span> : can(target, p.key) ? <span className="badge ok">Yes</span> : <span className="muted">No</span>}
                      </td>
                    )}
                    <td data-label="Permission" className="primary">{p.label}<span className="sub-line"><code>{p.key}</code></span></td>
                    <td data-label="Who">{p.who}</td>
                    <td data-label="Reach">{SCOPE_LABEL[p.scope]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="card" aria-labelledby="roles">
        <div className="card-head"><h2 id="roles">Standard roles</h2></div>
        <div className="card-body">
          <dl className="props">
            {Object.entries(STANDARD_ROLE_HELP).map(([r, h]) => <div key={r}><dt>{r}</dt><dd>{h}</dd></div>)}
            {MISSING_ROLES.map((r) => <div key={r}><dt>{r}</dt><dd className="muted">Not available. No role sits above Administrator, and nobody can edit roles or permissions yet. These roles are worked out from system role and department heads; nothing here is stored.</dd></div>)}
          </dl>
        </div>
      </section>
    </Shell>
  );
}
