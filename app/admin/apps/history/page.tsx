import Link from "next/link";
import { History } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDateTime } from "@/lib/tasks";
import { outcomeLabel } from "@/lib/launcher";

export const dynamic = "force-dynamic";
export const metadata = { title: "Application access history" };

export default async function AppHistory({ searchParams }: { searchParams: { app?: string; outcome?: string } }) {
  await requireAdmin();
  const apps = await db.launcherApp.findMany({ orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } });
  const appId = apps.some((a) => a.id === searchParams.app) ? searchParams.app! : "";
  const outcome = searchParams.outcome === "OPENED" || searchParams.outcome === "DENIED" ? searchParams.outcome : "";
  const events = await db.launcherEvent.findMany({
    where: { ...(appId ? { appId } : {}), ...(outcome ? { outcome } : {}) },
    orderBy: { createdAt: "desc" }, take: 200,
    select: { id: true, appId: true, appName: true, outcome: true, reason: true, createdAt: true, user: { select: { displayName: true, email: true } } },
  });
  return (
    <Shell>
      <PageHeader title="Application access history" crumbs={[{ label: "Administration" }, { label: "Applications", href: "/admin/apps" }, { label: "Access history" }]}
        description="Each time someone used the launcher to open an application, and each time they were refused. It shows the most recent 200. It cannot show what a person did inside the application." />
      <form method="get" className="panel filters" aria-label="Filter history">
        <Field id="app" label="Application"><select id="app" name="app" defaultValue={appId}><option value="">All applications</option>{apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field id="outcome" label="Result"><select id="outcome" name="outcome" defaultValue={outcome}><option value="">Opened and refused</option><option value="OPENED">Opened</option><option value="DENIED">Refused</option></select></Field>
        <div className="btn-row"><SubmitButton>Apply</SubmitButton>{(appId || outcome) && <Link className="btn quiet" href="/admin/apps/history">Clear</Link>}</div>
      </form>
      {events.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={History} title="No access recorded">Nothing matches. Opens and refusals appear here as people use the launcher.</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>When</th><th>Person</th><th>Application</th><th>Result</th></tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="primary">{fmtDateTime(e.createdAt)}</td>
                  <td data-label="Person">{e.user.displayName}<span className="sub-line">{e.user.email}</span></td>
                  <td data-label="Application">{e.appId ? <Link href={`/admin/apps/${e.appId}`}>{e.appName}</Link> : <>{e.appName}<span className="sub-line">Removed</span></>}</td>
                  <td data-label="Result"><span className={`badge ${e.outcome === "OPENED" ? "lv-resolved" : "lv-rejected"}`}>{outcomeLabel(e.outcome, e.reason)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
    </Shell>
  );
}
