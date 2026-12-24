import { randomUUID } from "node:crypto";
import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { createVendor } from "../actions";
import { VendorFields } from "../vendor-form";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add vendor" };

type P = { error?: string; name?: string; category?: string; contactName?: string; email?: string; phone?: string; notes?: string; clientToken?: string };

export default async function NewVendor(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "operations.vendors.manage")) redirect("/");
  return (
    <Shell>
      <PageHeader title="Add vendor" crumbs={[{ label: "Vendors", href: "/vendors" }, { label: "Add vendor" }]} description="Names are unique. A vendor is deactivated, never deleted." />
      <Flash error={searchParams.error} />
      <form action={createVendor} className="panel form-narrow">
        <input type="hidden" name="clientToken" value={searchParams.clientToken || randomUUID()} />
        <VendorFields v={searchParams} />
        <div className="btn-row"><SubmitButton >Add vendor</SubmitButton><Link className="btn ghost" href="/vendors">Cancel</Link></div>
      </form>
    </Shell>
  );
}
