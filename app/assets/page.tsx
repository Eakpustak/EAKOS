import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Server } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { ASSET_TYPES, ENVIRONMENTS, assetStatusLabel } from "@/lib/assets";
import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Technical assets" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Assets(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "tech.assets.read")) redirect("/");
  const q = param(searchParams.q, 80);
  const type = (ASSET_TYPES as readonly string[]).includes(param(searchParams.type)) ? param(searchParams.type) : "";
  const env = (ENVIRONMENTS as readonly string[]).includes(param(searchParams.env)) ? param(searchParams.env) : "";
  const status = ["ACTIVE", "RETIRED"].includes(param(searchParams.status)) ? param(searchParams.status) : "ACTIVE";
  const page = pageParam(searchParams.page);
  const where: Prisma.TechAssetWhereInput = {
    status: status as "ACTIVE" | "RETIRED",
    ...(type ? { assetType: type } : {}), ...(env ? { environment: env } : {}),
    ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
  };
  const [total, rows] = await Promise.all([
    db.techAsset.count({ where }),
    db.techAsset.findMany({ where, orderBy: { name: "asc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, name: true, assetType: true, environment: true, status: true, owner: { select: { displayName: true } } } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Technical assets" description="What exists and who owns it: servers, domains, repositories, accounts. Never store passwords, keys or tokens here."
        actions={can(user, "tech.assets.manage") && <Link className="btn" href="/assets/new"><Plus className="ic" aria-hidden="true" />Add asset</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <form className="filters card" method="get" action="/assets">
        <Field id="q" label="Search name"><input id="q" name="q" defaultValue={q} maxLength={80} /></Field>
        <Field id="type" label="Type"><select id="type" name="type" defaultValue={type}><option value="">Any</option>{ASSET_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        <Field id="env" label="Environment"><select id="env" name="env" defaultValue={env}><option value="">Any</option>{ENVIRONMENTS.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        <Field id="status" label="Status"><select id="status" name="status" defaultValue={status}><option value="ACTIVE">Active</option><option value="RETIRED">Retired</option></select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/assets">Clear</Link></div>
      </form>
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyState icon={Server} title="No assets found" action={!(q || type || env) && can(user, "tech.assets.manage") && <Link className="btn" href="/assets/new"><Plus className="ic" aria-hidden="true" />Add asset</Link>}>{q || type || env ? "No asset matches these filters." : "Register the first technical asset."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Asset</th><th>Type</th><th>Environment</th><th>Owner</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="primary"><Link className="row-link" href={`/assets/${a.id}`}>{a.name}</Link></td>
                    <td data-label="Type">{a.assetType}</td>
                    <td data-label="Environment">{a.environment}</td>
                    <td data-label="Owner">{a.owner ? <Person name={a.owner.displayName} /> : <span className="muted">Unassigned</span>}</td>
                    <td data-label="Status">{a.status === "ACTIVE" ? <span className="badge ok">{assetStatusLabel(a.status)}</span> : <span className="badge off">{assetStatusLabel(a.status)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/assets", { q, type, env, status, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
