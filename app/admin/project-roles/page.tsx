import { Plus, Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { MAX_ROLE_NAME, MIN_ROLE_NAME } from "@/lib/project-roles";
import { createRole, renameRole, setRoleActive } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Project roles" };

export default async function ProjectRoles(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const roles = await db.projectRole.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, active: true, _count: { select: { members: true } } },
  });
  return (
    <Shell>
      <PageHeader
        title="Project roles"
        crumbs={[{ label: "Administration" }, { label: "Project roles" }]}
        description="The roles a person can hold on a project, such as Project Manager or Developer. The project owner is separate and always shown as “Project owner”. Roles are retired, never deleted, so existing projects keep showing the role they were given."
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="table-wrap">
        <div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Role</th><th>In use</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="primary">
                    <form action={renameRole} className="inline-form">
                      <input type="hidden" name="id" value={r.id} />
                      <input name="name" defaultValue={r.name} minLength={MIN_ROLE_NAME} maxLength={MAX_ROLE_NAME} required aria-label={`Name of role ${r.name}`} />
                      <SubmitButton className="quiet"><Save className="ic" aria-hidden="true" />Rename</SubmitButton>
                    </form>
                  </td>
                  <td data-label="In use" className="num">{r._count.members} {r._count.members === 1 ? "assignment" : "assignments"}</td>
                  <td data-label="Status">{r.active ? <span className="badge ok">Active</span> : <span className="badge off">Retired</span>}</td>
                  <td>
                    <form action={setRoleActive}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="active" value={r.active ? "0" : "1"} />
                      <SubmitButton className="quiet">{r.active ? "Retire" : "Restore"}</SubmitButton>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <form action={createRole} className="panel filters" aria-label="Add a role">
        <div className="field" style={{ maxWidth: "20rem" }}><label htmlFor="new-role">New role</label>
          <input id="new-role" name="name" minLength={MIN_ROLE_NAME} maxLength={MAX_ROLE_NAME} required placeholder="e.g. Business Analyst" /></div>
        <div className="btn-row"><SubmitButton><Plus className="ic" aria-hidden="true" />Add role</SubmitButton></div>
      </form>
    </Shell>
  );
}
