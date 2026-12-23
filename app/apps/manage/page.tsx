import Link from "next/link";
import { redirect } from "next/navigation";
import { LayoutGrid, Plus, Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { param } from "@/lib/list-ui";
import { MAX_CATEGORY, MAX_DESCRIPTION, MAX_NAME, MAX_URL, SUGGESTED_CATEGORIES } from "@/lib/app-links";
import { can } from "@/lib/permissions";
import { createApp, deleteApp, updateApp } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Manage applications" };
type SP = Record<string, string | string[] | undefined>;

function Fields({ v, idp }: { v: { name?: string; url?: string; description?: string | null; category?: string }; idp: string }) {
  return (
    <div className="form-grid">
      <Field id={`${idp}-name`} label="Name" required><input id={`${idp}-name`} name="name" required minLength={2} maxLength={MAX_NAME} defaultValue={v.name ?? ""} autoComplete="off" /></Field>
      <Field id={`${idp}-category`} label="Category" required>
        <input id={`${idp}-category`} name="category" required minLength={2} maxLength={MAX_CATEGORY} list="app-categories" defaultValue={v.category ?? ""} autoComplete="off" />
      </Field>
      <div className="full"><Field id={`${idp}-url`} label="Web address" required hint="Starts with https:// (or http://). Never include a password or token in the address.">
        <input id={`${idp}-url`} name="url" type="url" required maxLength={MAX_URL} defaultValue={v.url ?? ""} placeholder="https://" autoComplete="off" /></Field></div>
      <div className="full"><Field id={`${idp}-description`} label="What it is for (optional)"><input id={`${idp}-description`} name="description" maxLength={MAX_DESCRIPTION} defaultValue={v.description ?? ""} autoComplete="off" /></Field></div>
    </div>
  );
}

export default async function ManageApplications(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "admin.apps.manage")) redirect("/apps");
  const rows = await db.appLink.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }], take: 500, select: { id: true, name: true, url: true, description: true, category: true } });
  const err = param(searchParams.error, 300);
  const keep = { name: param(searchParams.name, MAX_NAME), url: "", description: param(searchParams.description, MAX_DESCRIPTION), category: param(searchParams.category, MAX_CATEGORY) };
  return (
    <Shell>
      <PageHeader title="Manage applications" crumbs={[{ label: "Applications", href: "/apps" }, { label: "Manage" }]}
        description="Everyone sees this list on the Applications page. Deleting an entry removes only the link; the application itself is not touched." />
      <Flash error={err} ok={param(searchParams.ok, 300)} />
      <datalist id="app-categories">{[...new Set([...SUGGESTED_CATEGORIES, ...rows.map((r) => r.category)])].map((c) => <option key={c} value={c} />)}</datalist>
      <details className="card" open={!!err || rows.length === 0} style={{ marginBottom: "1rem" }}>
        <summary className="card-body"><b><Plus className="ic" aria-hidden="true" /> Add an application</b></summary>
        <form action={createApp} className="card-body form-narrow">
          <Fields v={keep} idp="new" />
          <div className="btn-row"><SubmitButton pendingLabel="Adding…">Add application</SubmitButton></div>
        </form>
      </details>
      {rows.length === 0 ? (
        <EmptyState icon={LayoutGrid} title="No applications yet">Add the first one above.</EmptyState>
      ) : (
        <div className="stack">
          {rows.map((a) => (
            <details key={a.id} className="card">
              <summary className="card-body"><b>{a.name}</b> <span className="muted">· {a.category} · {a.url}</span></summary>
              <div className="card-body">
                <form action={updateApp}>
                  <input type="hidden" name="id" value={a.id} />
                  <Fields v={a} idp={`e-${a.id}`} />
                  <div className="btn-row"><SubmitButton pendingLabel="Saving…"><Save className="ic" aria-hidden="true" />Save changes</SubmitButton></div>
                </form>
                <form action={deleteApp} className="btn-row">
                  <input type="hidden" name="id" value={a.id} />
                  <ConfirmSubmit label="Delete this application" title={`Delete ${a.name}?`} message="The link disappears from the Applications page for everyone. The application itself is not affected. You can add it again later." confirmLabel="Delete" danger />
                </form>
              </div>
            </details>
          ))}
        </div>
      )}
      <p className="muted" style={{ marginTop: "1rem" }}><Link href="/apps">Back to applications</Link></p>
    </Shell>
  );
}
