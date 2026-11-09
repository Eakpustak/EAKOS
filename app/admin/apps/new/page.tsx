import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { categoriesOf } from "@/lib/launcher";
import { createApp } from "../actions";
import { AppFields } from "../app-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add application" };

export default async function NewApp({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  await requireAdmin();
  const [cats, monitors] = await Promise.all([
    db.launcherApp.findMany({ distinct: ["category"], select: { category: true }, take: 200 }),
    db.monitor.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Add application" crumbs={[{ label: "Administration" }, { label: "Applications", href: "/admin/apps" }, { label: "Add" }]} description="Register the tool first, then choose who can open it. Nobody sees it until you do." />
      <Flash error={searchParams.error} />
      <form action={createApp} className="panel">
        <AppFields v={searchParams} categories={categoriesOf(cats)} monitors={monitors} />
        <div className="btn-row"><SubmitButton>Add application</SubmitButton><Link className="btn quiet" href="/admin/apps">Cancel</Link></div>
      </form>
    </Shell>
  );
}
