import Link from "next/link";
import { notFound } from "next/navigation";
import { History } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDateTime } from "@/lib/tasks";
import { categoriesOf, grantLabel, isInsecureUrl, outcomeLabel } from "@/lib/launcher";
import { AvailabilityBadge } from "@/lib/launcher-ui";
import { addGrant, deleteApp, removeGrant, setAppStatus, updateApp } from "../actions";
import { AppFields } from "../app-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit application" };

export default async function EditApp({ params, searchParams }: { params: { id: string }; searchParams: Record<string, string | undefined> }) {
  await requireAdmin();
  const a = await db.launcherApp.findUnique({
    where: { id: params.id },
    include: {
      monitor: { select: { status: true } },
      grants: { orderBy: { createdAt: "asc" }, include: { department: { select: { name: true } }, user: { select: { displayName: true } } } },
    },
  });
  if (!a) notFound();
  const [cats, monitors, departments, people, recent] = await Promise.all([
    db.launcherApp.findMany({ distinct: ["category"], select: { category: true }, take: 200 }),
    db.monitor.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, take: 500, select: { id: true, displayName: true } }),
    db.launcherEvent.findMany({ where: { appId: a.id }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, outcome: true, reason: true, createdAt: true, user: { select: { displayName: true } } } }),
  ]);
  // After a refused save the form shows what was typed; otherwise what is stored.
  const typed: Record<string, string | undefined> = searchParams.error ? searchParams : {};
  const values = {
    name: typed.name ?? a.name, url: typed.url ?? a.url, description: typed.description ?? a.description ?? "", icon: typed.icon ?? a.icon,
    category: typed.category ?? a.category, audience: typed.audience ?? (a.everyone ? "everyone" : "listed"), monitorId: typed.monitorId ?? a.monitorId ?? "",
  };
  const on = a.status === "ENABLED";
  return (
    <Shell>
      <PageHeader title={a.name} crumbs={[{ label: "Administration" }, { label: "Applications", href: "/admin/apps" }, { label: a.name }]}
        description={`${a.category} · ${on ? "On" : "Off"}`} actions={<AvailabilityBadge monitor={a.monitor} />} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {isInsecureUrl(a.url) && <Alert kind="info">This address uses http://, so people&rsquo;s sign-in to the application is not encrypted on the way. Use https:// if the application supports it.</Alert>}

      <section className="panel" aria-labelledby="details-h" style={{ marginBottom: "1.25rem" }}>
        <h2 id="details-h" style={{ marginTop: 0 }}>Details</h2>
        <form action={updateApp}>
          <input type="hidden" name="id" value={a.id} />
          <AppFields v={values} categories={categoriesOf(cats)} monitors={monitors} />
          <div className="btn-row"><SubmitButton>Save changes</SubmitButton></div>
        </form>
      </section>

      <section className="panel" aria-labelledby="access-h" style={{ marginBottom: "1.25rem" }}>
        <h2 id="access-h" style={{ marginTop: 0 }}>Who can open it</h2>
        {a.everyone ? (
          <Alert kind="info">This application is open to <b>every signed-in employee</b>. The rules below are kept but have no effect while it is open to everyone.</Alert>
        ) : a.grants.length === 0 ? (
          <Alert kind="info">Nobody can open this application yet. Add a rule below.</Alert>
        ) : null}
        {a.grants.length > 0 && (
          <ul className="grant-list" aria-label="Access rules">
            {a.grants.map((gr) => (
              <li key={gr.id}>
                <span>{grantLabel(gr)}<span className="sub-line">{gr.kind === "USER" ? "One person" : gr.kind === "HEAD" ? "Department heads only" : "All members of the department"}</span></span>
                <form action={removeGrant}>
                  <input type="hidden" name="appId" value={a.id} /><input type="hidden" name="grantId" value={gr.id} />
                  <SubmitButton className="quiet sm">Remove</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form action={addGrant} className="filters" style={{ margin: 0, padding: 0 }} aria-label="Add an access rule">
          <input type="hidden" name="appId" value={a.id} />
          <Field id="kind" label="Rule for">
            <select id="kind" name="kind" defaultValue="DEPARTMENT">
              <option value="DEPARTMENT">Everyone in a department</option>
              <option value="HEAD">Heads of a department</option>
              <option value="USER">One person</option>
            </select>
          </Field>
          <Field id="departmentId" label="Department" hint="For the first two rules.">
            <select id="departmentId" name="departmentId" defaultValue=""><option value="">Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </Field>
          <Field id="userId" label="Person" hint="For “One person”.">
            <select id="userId" name="userId" defaultValue=""><option value="">Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
          </Field>
          <div className="btn-row"><SubmitButton>Add rule</SubmitButton></div>
        </form>
      </section>

      <section className="panel" aria-labelledby="hist-h" style={{ marginBottom: "1.25rem" }}>
        <div className="card-head" style={{ padding: 0, border: 0, marginBottom: ".75rem" }}>
          <h2 id="hist-h" style={{ margin: 0 }}>Recent access</h2>
          <Link className="btn quiet sm" href={`/admin/apps/history?app=${a.id}`}><History className="ic" aria-hidden="true" />Full history</Link>
        </div>
        {recent.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nobody has used the launcher to open it yet.</p> : (
          <ul className="grant-list" aria-label="Recent access" style={{ marginBottom: 0 }}>
            {recent.map((e) => <li key={e.id}><span>{e.user.displayName}<span className="sub-line">{fmtDateTime(e.createdAt)}</span></span><span className={`badge ${e.outcome === "OPENED" ? "lv-resolved" : "lv-rejected"}`}>{outcomeLabel(e.outcome, e.reason)}</span></li>)}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="state-h">
        <h2 id="state-h" style={{ marginTop: 0 }}>Turn off or remove</h2>
        <p className="muted">Turning it off hides it from everyone and blocks opening, but keeps its rules. Removing deletes it and its rules; the access history is kept.</p>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <form action={setAppStatus}>
            <input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value={on ? "DISABLED" : "ENABLED"} />
            <SubmitButton className="quiet">{on ? "Turn off" : "Turn on"}</SubmitButton>
          </form>
          <form action={deleteApp}>
            <input type="hidden" name="id" value={a.id} />
            <ConfirmSubmit danger label="Remove application" title={`Remove ${a.name}?`} message="It disappears from everyone's launcher and its access rules are deleted. Its access history is kept. This cannot be undone." confirmLabel="Remove" />
          </form>
        </div>
      </section>
    </Shell>
  );
}
