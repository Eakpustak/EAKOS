import Link from "next/link";
import { Pencil } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { MembershipEditor } from "@/lib/membership-editor";
import { Flash } from "@/lib/task-ui";
import { Avatar, DepartmentTags, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { createUser } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Manage people" };
const PAGE_SIZE = 30;
type SP = Record<string, string | string[] | undefined>;

export default async function ManageUsers(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const page = pageParam(searchParams.page);
  const q = param(searchParams.q, 60);
  const where = q ? { OR: [{ displayName: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }] } : {};
  const [total, people, departments] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where, orderBy: [{ status: "asc" }, { displayName: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, displayName: true, email: true, status: true, systemRole: true, memberships: { select: { type: true, isPrimary: true, department: { select: { name: true } } } } },
    }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  // After a failed "add person" the action sends the non-secret input back so the form is not retyped.
  const depts = param(searchParams.depts, 600).split(",").filter(Boolean);
  const heads = new Set(param(searchParams.heads, 600).split(",").filter(Boolean));
  const primary = param(searchParams.primary, 40);
  const initial = depts.map((id) => ({ departmentId: id, type: heads.has(id) ? "HEAD" : "MEMBER", isPrimary: id === primary }));
  return (
    <Shell>
      <PageHeader title="Manage people" crumbs={[{ label: "Administration" }, { label: "Manage people" }]} description="Add people and set their departments. A new person must choose their own password at first sign-in." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <details className="card mb-4" open={!!param(searchParams.error)}>
        <summary className="card-body"><b>Add a person</b></summary>
        <form action={createUser} className="card-body form-narrow">
          <div className="form-grid">
            <Field id="displayName" label="Name" required><input id="displayName" name="displayName" required maxLength={80} defaultValue={param(searchParams.displayName, 80)} autoComplete="off" /></Field>
            <Field id="email" label="Email" required><input id="email" name="email" type="email" required maxLength={120} defaultValue={param(searchParams.email, 120)} autoComplete="off" /></Field>
            <Field id="password" label="Temporary password" required hint="They must replace it when they first sign in."><input id="password" name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
          </div>
          <MembershipEditor departments={departments} initial={initial} />
          <div className="btn-row"><SubmitButton pendingLabel="Adding…">Add person</SubmitButton></div>
        </form>
      </details>
      <form className="filters card" method="get" action="/admin/users">
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} maxLength={60} placeholder="Name or email" /></Field>
        <div className="btn-row"><SubmitButton className="btn">Search</SubmitButton><Link className="btn quiet" href="/admin/users">Clear</Link></div>
      </form>
      <div className="table-wrap">
        <div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Name</th><th>Email</th><th>Departments</th><th>Role</th><th>Status</th><th><span className="sr-only">Manage</span></th></tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td className="primary"><Avatar name={p.displayName} size="sm" /> {p.displayName}</td>
                  <td data-label="Email">{p.email}</td>
                  <td data-label="Departments"><DepartmentTags memberships={p.memberships} /></td>
                  <td data-label="Role">{p.systemRole === "ADMIN" ? "Administrator" : "Member"}</td>
                  <td data-label="Status">{p.status === "ACTIVE" ? <span className="badge ok">Active</span> : <span className="badge off">Deactivated</span>}</td>
                  <td><Link className="btn quiet sm" href={`/admin/users/${encodeURIComponent(p.id)}`}><Pencil className="ic" aria-hidden="true" />Manage</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(pg) => listHref("/admin/users", { q, page: pg > 1 ? pg : null })} />
      </div>
    </Shell>
  );
}
