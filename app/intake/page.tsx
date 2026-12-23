import { redirect } from "next/navigation";
import { Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { Field, PageHeader } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { loadIntakeRules } from "@/lib/enquiry-assign-server";
import { chooseOwner } from "@/lib/enquiry-assign";
import { saveIntakeRules } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Enquiry assignment" };
type SP = Record<string, string | string[] | undefined>;

/** V3 slice 5.2: head of Sales only. Built outside /admin (Administrator-only, RULES 2.7), like /time-limits. */
export default async function IntakePage(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "sales.intake.manage")) redirect("/");
  const r = await loadIntakeRules();
  const paused = new Set(r.pausedIds);
  const next = chooseOwner({ memberIds: r.members.map((m) => m.id), headIds: r.members.filter((m) => m.isHead).map((m) => m.id), pausedIds: r.pausedIds, fixedOwnerId: r.fixedOwnerId, pointer: r.pointer });
  const nameOf = (id: string | null) => r.members.find((m) => m.id === id)?.name;
  return (
    <Shell>
      <PageHeader title="Enquiry assignment" description="Who receives new enquiries from the public website form. Each enquiry goes to the next active person in turn. A fixed owner, if you set one, receives every enquiry instead." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <section className="card" style={{ marginTop: "1.25rem" }} aria-labelledby="intake-h">
        <div className="card-head"><h2 id="intake-h">Website enquiries</h2></div>
        <div className="card-body">
          {next ? <p className="muted" style={{ marginTop: 0 }}>Next enquiry goes to <strong>{nameOf(next.ownerId) ?? "a former member"}</strong>{next.reason === "head_fallback" ? " (the Sales head, because nobody else is available)" : next.reason === "fixed" ? " (the fixed owner)" : ""}.</p>
            : <p className="muted" role="status" style={{ marginTop: 0 }}>There is nobody to receive enquiries. The public form tells visitors to try later until a Sales head is active.</p>}
          <form action={saveIntakeRules} className="form-narrow">
            <fieldset>
              <legend>Paused (skipped in the rotation, for example on leave)</legend>
              {r.members.length === 0 && <p className="muted">No active members of Sales &amp; Marketing.</p>}
              {r.members.map((m) => (
                <label key={m.id} style={{ display: "flex", gap: ".5rem", alignItems: "center", margin: ".35rem 0" }}>
                  <input type="checkbox" name="paused" value={m.id} defaultChecked={paused.has(m.id)} />
                  <span>{m.name}{m.isHead ? " (head)" : ""}</span>
                </label>
              ))}
            </fieldset>
            <Field id="fixedOwner" label="Fixed owner" hint="Optional. Must be active and not paused. While set, every website enquiry goes to this person and the rotation does not move.">
              <select id="fixedOwner" name="fixedOwner" defaultValue={r.fixedOwnerId ?? ""} aria-describedby="fixedOwner-hint">
                <option value="">No fixed owner (take turns)</option>
                {r.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <div className="btn-row"><SubmitButton pendingLabel="Saving…"><Save className="ic" aria-hidden="true" />Save</SubmitButton></div>
          </form>
        </div>
      </section>
    </Shell>
  );
}
