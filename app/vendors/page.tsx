import Link from "next/link";
import { can } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { Building2, Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { VENDOR_CATEGORIES, vendorStatusLabel } from "@/lib/vendors";
import { Pager, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vendors" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Vendors(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "operations.vendors.read")) redirect("/");
  const q = param(searchParams.q, 80);
  const category = (VENDOR_CATEGORIES as readonly string[]).includes(param(searchParams.category)) ? param(searchParams.category) : "";
  const status = ["ACTIVE", "INACTIVE"].includes(param(searchParams.status)) ? param(searchParams.status) : "ACTIVE";
  const page = pageParam(searchParams.page);
  const where: Prisma.VendorWhereInput = {
    status: status as "ACTIVE" | "INACTIVE",
    ...(category ? { category } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { contactName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    db.vendor.count({ where }),
    db.vendor.findMany({ where, orderBy: { name: "asc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, name: true, category: true, contactName: true, email: true, phone: true, status: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Vendors" description="Who the company buys from. Vendors are deactivated, never deleted, so old purchases and invoices keep their link."
        actions={can(user, "operations.vendors.manage") && <Link className="btn" href="/vendors/new"><Plus className="ic" aria-hidden="true" />Add vendor</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <form className="filters card" method="get" action="/vendors">
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} maxLength={80} placeholder="Name, contact or email" /></Field>
        <Field id="category" label="Category"><select id="category" name="category" defaultValue={category}><option value="">Any</option>{VENDOR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
        <Field id="status" label="Status"><select id="status" name="status" defaultValue={status}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/vendors">Clear</Link></div>
      </form>
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyState icon={Building2} title="No vendors found" action={!(q || category) && can(user, "operations.vendors.manage") && <Link className="btn" href="/vendors/new"><Plus className="ic" aria-hidden="true" />Add vendor</Link>}>{q || category ? "No vendor matches these filters." : "Add the first vendor to start raising purchase requests."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Vendor</th><th>Category</th><th>Contact</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id}>
                    <td className="primary"><Link className="row-link" href={`/vendors/${v.id}`}>{v.name}</Link></td>
                    <td data-label="Category">{v.category}</td>
                    <td data-label="Contact">{[v.contactName, v.email, v.phone].filter(Boolean).join(" · ") || "—"}</td>
                    <td data-label="Status">{v.status === "ACTIVE" ? <span className="badge ok">{vendorStatusLabel(v.status)}</span> : <span className="badge off">{vendorStatusLabel(v.status)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/vendors", { q, category, status, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
