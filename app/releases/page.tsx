import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { RELEASE_STATUS_LABEL } from "@/lib/releases";
import { ReleaseTable } from "@/lib/release-ui";
import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Releases" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;
const STATUSES = ["PLANNED", "DEPLOYED", "FAILED", "ROLLED_BACK", "CANCELLED"] as const;

export default async function Releases(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "tech.releases.read")) redirect("/");
  const status = (STATUSES as readonly string[]).includes(param(searchParams.status)) ? param(searchParams.status) : "";
  const assetId = param(searchParams.asset, 40);
  const page = pageParam(searchParams.page);
  const where: Prisma.ReleaseWhereInput = { ...(status ? { status: status as (typeof STATUSES)[number] } : {}), ...(assetId ? { assetId } : {}) };
  const [total, rows, assets] = await Promise.all([
    db.release.count({ where }),
    db.release.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, version: true, environment: true, status: true, createdAt: true, deployedAt: true, asset: { select: { name: true } } } }),
    db.techAsset.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Releases" description="Deployment records for technical assets. Code stays in GitHub: only a version, commit id and link are kept here."
        actions={can(user, "tech.releases.create") && <Link className="btn" href="/releases/new"><Plus className="ic" aria-hidden="true" />New release</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <form className="filters card" method="get" action="/releases">
        <Field id="status" label="Status"><select id="status" name="status" defaultValue={status}><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{RELEASE_STATUS_LABEL[s] ?? s}</option>)}</select></Field>
        <Field id="asset" label="Asset"><select id="asset" name="asset" defaultValue={assetId}><option value="">Any</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/releases">Clear</Link></div>
      </form>
      <ReleaseTable rows={rows} empty={status || assetId ? "No release matches these filters." : "No releases recorded yet."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/releases", { status, asset: assetId, page: p > 1 ? p : null })} />
    </Shell>
  );
}
