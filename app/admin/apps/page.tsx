import Link from "next/link";
import { History, LayoutGrid, Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { audienceSummary, isInsecureUrl } from "@/lib/launcher";
import { AppIcon, AvailabilityBadge } from "@/lib/launcher-ui";
import { setAppStatus } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Applications (admin)" };

export default async function AdminApps({ searchParams }: { searchParams: { error?: string; ok?: string } }) {
  await requireAdmin();
  const apps = await db.launcherApp.findMany({
    orderBy: [{ category: "asc" }, { name: "asc" }], take: 200,
    select: { id: true, name: true, url: true, icon: true, category: true, status: true, everyone: true, grants: { select: { kind: true, departmentId: true, userId: true } }, monitor: { select: { status: true } } },
  });
  return (
    <Shell>
      <PageHeader
        title="Applications"
        crumbs={[{ label: "Administration" }, { label: "Applications" }]}
        description="The tools employees reach from the launcher, and who may open each. Being an administrator does not put an application on your own launcher: grant it to yourself like anyone else."
        actions={<>
          <Link className="btn quiet" href="/admin/apps/history"><History className="ic" aria-hidden="true" />Access history</Link>
          <Link className="btn" href="/admin/apps/new"><Plus className="ic" aria-hidden="true" />Add application</Link>
        </>}
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {apps.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={LayoutGrid} title="No applications registered" action={<Link className="btn" href="/admin/apps/new">Add the first application</Link>}>Add the tools your team uses, such as GitHub, Uptime Kuma or Vaultwarden, then choose who can open each.</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Application</th><th>Category</th><th>Who can open it</th><th>Availability</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id}>
                  <td className="primary">
                    <span className="person"><span className="app-ico" style={{ width: "1.9rem", height: "1.9rem" }}><AppIcon icon={a.icon} /></span>
                      <span><Link href={`/admin/apps/${a.id}`}>{a.name}</Link><span className="sub-line">{a.url}{isInsecureUrl(a.url) && " (not encrypted)"}</span></span></span>
                  </td>
                  <td data-label="Category">{a.category}</td>
                  <td data-label="Who can open it">{audienceSummary(a)}</td>
                  <td data-label="Availability"><AvailabilityBadge monitor={a.monitor} /></td>
                  <td data-label="Status">{a.status === "ENABLED" ? <span className="badge ok">On</span> : <span className="badge off">Off</span>}</td>
                  <td>
                    <div className="btn-row" style={{ margin: 0 }}>
                      <Link className="btn quiet sm" href={`/admin/apps/${a.id}`}>Edit</Link>
                      <form action={setAppStatus}>
                        <input type="hidden" name="id" value={a.id} /><input type="hidden" name="from" value="list" />
                        <input type="hidden" name="status" value={a.status === "ENABLED" ? "DISABLED" : "ENABLED"} />
                        <SubmitButton className="quiet sm">{a.status === "ENABLED" ? "Turn off" : "Turn on"}</SubmitButton>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
    </Shell>
  );
}
