import Link from "next/link";
import { Settings2, UserPlus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { MembershipEditor } from "@/lib/membership-editor";
import { Flash } from "@/lib/task-ui";
import { DepartmentTags, Field, PageHeader, Person } from "@/lib/ui";
import { createUser, resetUserPassword, setUserStatus } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

type Params = { error?: string; ok?: string; email?: string; displayName?: string; depts?: string; heads?: string; primary?: string };

const csv = (v?: string) => (v ? v.split(",").filter(Boolean) : []);

export default async function ManageUsers({ searchParams }: { searchParams: Params }) {
  const admin = await requireAdmin();
  const [users, departments] = await Promise.all([
    db.user.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true, displayName: true, email: true, status: true, systemRole: true,
        memberships: { select: { type: true, isPrimary: true, department: { select: { name: true } } } },
      },
    }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const v = searchParams;
  // Re-fill the department picker after a validation error.
  const heads = new Set(csv(v.heads));
  const restored = csv(v.depts).map((departmentId) => ({ departmentId, type: heads.has(departmentId) ? "HEAD" : "MEMBER", isPrimary: departmentId === v.primary }));
  return (
    <Shell>
      <PageHeader
        title="Manage people"
        crumbs={[{ label: "Administration" }, { label: "Manage people" }]}
        description="Add people, put them in one or more departments, and deactivate accounts that should no longer sign in."
      />

      <section className="card" aria-labelledby="add-h" style={{ marginBottom: "1.75rem" }}>
        <div className="card-head"><h2 id="add-h">Add a person</h2></div>
        <div className="card-body">
          <Flash error={v.error} ok={v.ok} />
          <form action={createUser}>
            <div className="form-grid">
              <Field id="displayName" label="Full name" required>
                <input id="displayName" name="displayName" defaultValue={v.displayName ?? ""} maxLength={120} required />
              </Field>
              <Field id="email" label="Email" required hint="Notification emails are sent to this address.">
                <input id="email" name="email" type="email" defaultValue={v.email ?? ""} required />
              </Field>
              <div className="full">
                <Field id="password" label="Temporary password" required hint="At least 10 characters. Share it securely. They must replace it when they first sign in.">
                  <input id="password" name="password" type="text" minLength={10} required autoComplete="off" />
                </Field>
              </div>
              <div className="full"><MembershipEditor departments={departments} initial={restored} /></div>
            </div>
            <div className="btn-row"><SubmitButton ><UserPlus className="ic" aria-hidden="true" />Add person</SubmitButton></div>
          </form>
        </div>
      </section>

      <section className="section" aria-labelledby="people-h">
        <div className="section-head"><h2 id="people-h">People <span className="muted num">({users.length})</span></h2></div>
        <div className="table-wrap">
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Name</th><th>Departments</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="primary"><Person name={u.displayName} sub={u.email} /></td>
                    <td data-label="Departments"><DepartmentTags memberships={u.memberships} /></td>
                    <td data-label="Role">{u.systemRole === "ADMIN" ? <span className="badge head">Administrator</span> : "Member"}</td>
                    <td data-label="Status">{u.status === "ACTIVE" ? <span className="badge ok">Active</span> : <span className="badge off">Deactivated</span>}</td>
                    <td data-label="">
                      <div className="row-actions">
                        <Link className="btn quiet sm" href={`/admin/users/${u.id}`}><Settings2 className="ic" aria-hidden="true" />Departments</Link>
                        <form action={setUserStatus}>
                          <input type="hidden" name="id" value={u.id} />
                          <input type="hidden" name="status" value={u.status === "ACTIVE" ? "DEACTIVATED" : "ACTIVE"} />
                          {u.status === "ACTIVE" ? (
                            <ConfirmSubmit danger label="Deactivate" title={`Deactivate ${u.displayName}?`}
                              message="They will be signed out of new requests immediately and can no longer sign in. Their tasks and history are kept. You can reactivate them later."
                              confirmLabel="Deactivate" />
                          ) : <SubmitButton className="quiet sm">Reactivate</SubmitButton>}
                        </form>
                      </div>
                      {u.id !== admin.id && (
                        <details style={{ marginTop: ".5rem" }}>
                          <summary>Reset password</summary>
                          <form action={resetUserPassword} style={{ marginTop: ".5rem" }}>
                            <input type="hidden" name="id" value={u.id} />
                            <label className="sr-only" htmlFor={`pw-${u.id}`}>Temporary password for {u.displayName}</label>
                            <input id={`pw-${u.id}`} name="password" type="text" minLength={10} maxLength={72} required autoComplete="off" placeholder="New temporary password" />
                            <SubmitButton className="quiet sm">Set password</SubmitButton>
                          </form>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </Shell>
  );
}
