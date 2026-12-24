import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDate, fmtDateTime } from "@/lib/tasks";
import { EQUIPMENT_ACTION_LABEL, EQUIPMENT_STATUS_LABEL, availableEquipmentActions, type EquipmentAction, type EquipmentStatus } from "@/lib/equipment";
import { actOnEquipment } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Equipment item" };

export default async function EquipmentItem(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "people.equipment.manage")) redirect("/equipment");
  const e = await db.equipment.findUnique({
    where: { id: params.id },
    include: { holder: { select: { displayName: true } }, events: { orderBy: { createdAt: "desc" }, take: 100, include: { actor: { select: { displayName: true } } } } },
  });
  if (!e) redirect("/equipment");
  const actions = availableEquipmentActions(e.status);
  const people = actions.includes("assign") ? await db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }) : [];
  const names = new Map((await db.user.findMany({ where: { id: { in: e.events.map((x) => x.toUserId).filter((x): x is string => !!x) } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  return (
    <Shell>
      <PageHeader title={`${e.tag} · ${e.name}`} crumbs={[{ label: "Equipment", href: "/equipment" }, { label: e.tag }]} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          <section className="card"><div className="card-body">
            <dl className="dl">
              <div><dt>Status</dt><dd>{EQUIPMENT_STATUS_LABEL[e.status as EquipmentStatus]}</dd></div>
              <div><dt>Held by</dt><dd>{e.holder?.displayName ?? "—"}{e.assignedAt ? ` since ${fmtDate(e.assignedAt)}` : ""}</dd></div>
              <div><dt>Category</dt><dd>{e.category}</dd></div>
              <div><dt>Serial</dt><dd>{e.serial ?? "—"}</dd></div>
              <div><dt>Bought on</dt><dd>{e.purchasedOn ? fmtDate(e.purchasedOn) : "—"}</dd></div>
            </dl>
            {e.notes && <p className="pre-line">{e.notes}</p>}
          </div></section>
          <section className="card"><div className="card-body">
            <h2>History</h2>
            <ul className="list">{e.events.map((x) => (
              <li key={x.id}><div className="grow"><b>{x.action === "add" ? "Added" : EQUIPMENT_ACTION_LABEL[x.action as EquipmentAction] ?? x.action}{x.toUserId ? ` to ${names.get(x.toUserId) ?? "someone"}` : ""}</b>
                <span className="sub-line muted">{x.actor.displayName} · {fmtDateTime(x.createdAt)}{x.note ? ` · ${x.note}` : ""}</span></div></li>
            ))}</ul>
          </div></section>
        </div>
        <aside className="stack">
          {actions.length > 0 && <section className="card"><div className="card-body stack">
            <h2>Change</h2>
            {actions.map((a) => (
              <form key={a} action={actOnEquipment} className="stack">
                <input type="hidden" name="id" value={e.id} /><input type="hidden" name="action" value={a} />
                {a === "assign" && <Field id="userId" label="Hand to" required><select id="userId" name="userId" required defaultValue=""><option value="" disabled>Choose a person</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></Field>}
                <Field id={`note-${a}`} label="Note"><input id={`note-${a}`} name="note" maxLength={300} /></Field>
                <div className="btn-row"><SubmitButton className={a === "retire" ? "quiet" : undefined}>{({ assign: "Hand over", return: "Mark returned", repair: "Send for repair", repaired: "Back in stock", retire: "Retire" } as Record<EquipmentAction, string>)[a]}</SubmitButton></div>
              </form>
            ))}
          </div></section>}
        </aside>
      </div>
    </Shell>
  );
}
