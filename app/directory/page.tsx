import { can } from "@/lib/permissions";
import Link from "next/link";
import { Users } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Avatar, DepartmentTags, EmptyState, Field, PageHeader } from "@/lib/ui";

import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Directory" };
const PAGE_SIZE = 30;
type SP = Record<string, string | string[] | undefined>;

export default async function Directory(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const viewer = await requireUser();
  const seeInactive = can(viewer, "people.inactive.read");
  const q = param(searchParams.q, 60);
  const dept = param(searchParams.dept, 40);
  const showInactive = seeInactive && param(searchParams.inactive) === "1";
  const page = pageParam(searchParams.page);
  const where: Prisma.UserWhereInput = {
    ...(showInactive ? {} : { status: "ACTIVE" }),
    ...(dept ? { memberships: { some: { departmentId: dept } } } : {}),
    ...(q ? { OR: [{ displayName: { contains: q, mode: "insensitive" } }, { designation: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const [total, people, departments] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where, orderBy: { displayName: "asc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, displayName: true, email: true, designation: true, status: true, memberships: { select: { type: true, isPrimary: true, department: { select: { name: true } } } } },
    }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Directory" description="Everyone in the company, with their department and role. Contact details only; private records stay in their own modules." />
      <form className="filters card" method="get" action="/directory">
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} maxLength={60} placeholder="Name, role or email" /></Field>
        <Field id="dept" label="Department"><select id="dept" name="dept" defaultValue={dept}><option value="">All</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        {seeInactive && <label className="check"><input type="checkbox" name="inactive" value="1" defaultChecked={showInactive} /> Include deactivated</label>}
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/directory">Clear</Link></div>
      </form>
      <div className="table-wrap">
        {people.length === 0 ? (
          <EmptyState icon={Users} title="No one found">No person matches these filters.</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Name</th><th>Role</th><th>Departments</th><th>Email</th></tr></thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id}>
                    <td className="primary"><Link className="row-link" href={`/directory/${p.id}`}><Avatar name={p.displayName} size="sm" /> {p.displayName}</Link>{p.status !== "ACTIVE" && <span className="sub-line">Deactivated</span>}</td>
                    <td data-label="Role">{p.designation ?? <span className="muted">—</span>}</td>
                    <td data-label="Departments"><DepartmentTags memberships={p.memberships} /></td>
                    <td data-label="Email">{p.email}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(pg) => listHref("/directory", { q, dept, inactive: showInactive ? "1" : "", page: pg > 1 ? pg : null })} />
      </div>
    </Shell>
  );
}
