import Link from "next/link";
import { Laptop } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDate } from "@/lib/tasks";
import { EQUIPMENT_CATEGORIES, EQUIPMENT_STATUSES, EQUIPMENT_STATUS_LABEL, type EquipmentStatus } from "@/lib/equipment";
import { addEquipment } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Equipment" };

/** Managers see the whole register; everyone else sees what they hold. */
export default async function EquipmentPage(
  props: { searchParams: Promise<{ error?: string; ok?: string; status?: string; q?: string }> }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const manage = can(user, "people.equipment.manage");
  const status = (EQUIPMENT_STATUSES as readonly string[]).includes(searchParams.status ?? "") ? searchParams.status! : "";
  const q = (searchParams.q ?? "").trim().slice(0, 80);
  const rows = await db.equipment.findMany({
    where: manage
      ? { ...(status ? { status } : { status: { not: "RETIRED" } }), ...(q ? { OR: [{ tag: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }, { serial: { contains: q, mode: "insensitive" } }, { holder: { displayName: { contains: q, mode: "insensitive" } } }] } : {}) }
      : { holderId: user.id },
    orderBy: { tag: "asc" }, take: 500,
    include: { holder: { select: { displayName: true } } },
  });
  return (
    <Shell>
      <PageHeader title={manage ? "Equipment" : "My equipment"} description={manage ? "Laptops, phones and other company equipment, and who holds them." : "Company equipment handed to you. Tell Operations if something is wrong."} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {manage && (
        <form className="filters mb-4" method="get">
          <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} placeholder="Tag, name, serial or person" /></Field>
          <Field id="status" label="Status"><select id="status" name="status" defaultValue={status}><option value="">All but retired</option>{EQUIPMENT_STATUSES.map((s) => <option key={s} value={s}>{EQUIPMENT_STATUS_LABEL[s]}</option>)}</select></Field>
          <div className="btn-row"><SubmitButton className="ghost">Filter</SubmitButton></div>
        </form>
      )}
      <div className={manage ? "layout-2" : ""}>
        <div className="stack">
          {rows.length === 0 ? <div className="table-wrap"><EmptyState icon={Laptop} title="Nothing here">{manage ? "Add the first item with the form." : "You hold no company equipment."}</EmptyState></div> : (
            <div className="table-wrap"><div className="table-scroll"><table className="responsive">
              <thead><tr><th>Tag</th><th>Item</th><th>Status</th><th>Held by</th><th>Since</th></tr></thead>
              <tbody>{rows.map((e) => (
                <tr key={e.id}>
                  <td className="primary">{manage ? <Link className="row-link" href={`/equipment/${e.id}`}>{e.tag}</Link> : e.tag}</td>
                  <td data-label="Item">{e.name}<span className="sub-line muted">{e.category}{e.serial ? ` · ${e.serial}` : ""}</span></td>
                  <td data-label="Status">{EQUIPMENT_STATUS_LABEL[e.status as EquipmentStatus] ?? e.status}</td>
                  <td data-label="Held by">{e.holder?.displayName ?? "—"}</td>
                  <td data-label="Since">{e.assignedAt ? fmtDate(e.assignedAt) : "—"}</td>
                </tr>
              ))}</tbody>
            </table></div></div>
          )}
        </div>
        {manage && (
          <aside className="stack"><section className="card"><div className="card-body">
            <h2>Add equipment</h2>
            <form action={addEquipment} className="stack">
              <Field id="tag" label="Asset tag" required><input id="tag" name="tag" required maxLength={31} placeholder="LT-014" /></Field>
              <Field id="name" label="Name" required><input id="name" name="name" required maxLength={120} placeholder="MacBook Air 13 M3" /></Field>
              <Field id="category" label="Category" required><select id="category" name="category" required>{EQUIPMENT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field id="serial" label="Serial number"><input id="serial" name="serial" maxLength={80} /></Field>
              <Field id="purchasedOn" label="Bought on"><input id="purchasedOn" name="purchasedOn" type="date" /></Field>
              <Field id="notes" label="Notes"><textarea id="notes" name="notes" rows={2} maxLength={1000} /></Field>
              <div className="btn-row"><SubmitButton>Add</SubmitButton></div>
            </form>
          </div></section></aside>
        )}
      </div>
    </Shell>
  );
}
