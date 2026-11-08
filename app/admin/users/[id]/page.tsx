import Link from "next/link";
import { notFound } from "next/navigation";
import { Bell, BellOff, Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { MembershipEditor } from "@/lib/membership-editor";
import { Flash } from "@/lib/task-ui";
import { Avatar, DepartmentTags, PageHeader } from "@/lib/ui";
import { updateMemberships, updateProfile } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

export default async function ManagePerson({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  await requireAdmin();
  const [person, departments] = await Promise.all([
    db.user.findUnique({
      where: { id: params.id },
      select: {
        id: true, displayName: true, email: true, designation: true, joinedOn: true, status: true, systemRole: true, emailNotifications: true,
        memberships: { select: { departmentId: true, type: true, isPrimary: true, department: { select: { name: true } } } },
      },
    }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  if (!person) notFound();

  return (
    <Shell>
      <PageHeader
        title={person.displayName}
        crumbs={[{ label: "Administration" }, { label: "Manage people", href: "/admin/users" }, { label: person.displayName }]}
        description="A person can belong to several departments, with one primary. Being head of a department lets them approve its requests and see its tasks; plain members do not see other people's work."
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="layout-2">
        <div className="stack">
        <section className="card" aria-labelledby="profile-h">
          <div className="card-head"><h2 id="profile-h">Profile</h2></div>
          <div className="card-body">
            <form action={updateProfile}>
              <input type="hidden" name="id" value={person.id} />
              <div className="filters" style={{ padding: 0, margin: 0 }}>
                <div className="field" style={{ maxWidth: "none" }}><label htmlFor="designation">Designation</label>
                  <input id="designation" name="designation" maxLength={80} defaultValue={person.designation ?? ""} placeholder="e.g. Sales Executive" /></div>
                <div className="field"><label htmlFor="joinedOn">Joining date</label>
                  <input id="joinedOn" name="joinedOn" type="date" defaultValue={person.joinedOn?.toISOString().slice(0, 10) ?? ""} /></div>
              </div>
              <div className="btn-row"><SubmitButton><Save className="ic" aria-hidden="true" />Save profile</SubmitButton></div>
            </form>
          </div>
        </section>
        <section className="card" aria-labelledby="dept-h">
          <div className="card-head"><h2 id="dept-h">Departments</h2></div>
          <div className="card-body">
            <form action={updateMemberships}>
              <input type="hidden" name="id" value={person.id} />
              <MembershipEditor departments={departments} initial={person.memberships.map((m) => ({ departmentId: m.departmentId, type: m.type, isPrimary: m.isPrimary }))} />
              <div className="btn-row">
                <SubmitButton ><Save className="ic" aria-hidden="true" />Save departments</SubmitButton>
                <Link className="btn quiet" href="/admin/users">Back to people</Link>
              </div>
            </form>
          </div>
        </section>
        </div>

        <aside className="stack" aria-label="Person summary">
          <div className="card">
            <div className="card-body">
              <div className="person-hero">
                <Avatar name={person.displayName} size="lg" />
                <div><b>{person.displayName}</b><span className="muted">{person.email}</span></div>
              </div>
              <dl className="props" style={{ marginTop: "1.1rem" }}>
                <div><dt>Role</dt><dd>{person.systemRole === "ADMIN" ? "Administrator" : "Member"}</dd></div>
                <div><dt>Status</dt><dd>{person.status === "ACTIVE" ? <span className="badge ok">Active</span> : <span className="badge off">Deactivated</span>}</dd></div>
                <div><dt>Current departments</dt><dd><DepartmentTags memberships={person.memberships} /></dd></div>
                <div>
                  <dt>Email notifications</dt>
                  <dd>{person.emailNotifications
                    ? <span className="inline-ic"><Bell className="ic" aria-hidden="true" /> On</span>
                    : <span className="inline-ic muted"><BellOff className="ic" aria-hidden="true" /> Off (their choice)</span>}</dd>
                </div>
              </dl>
            </div>
          </div>
        </aside>
      </div>
    </Shell>
  );
}
