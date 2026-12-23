import { redirect } from "next/navigation";
import { Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { Field, PageHeader } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { SLA_FIELDS, fieldsOf, formatLimit, type SlaField, type SlaGroup, type SlaResolved } from "@/lib/sla";
import { loadSla } from "@/lib/sla-server";
import { saveDealLimits, saveDeliveryLimits } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Time limits" };
type SP = Record<string, string | string[] | undefined>;

const SOURCE_NOTE = { saved: "Saved here", env: "From the server setting HANDOVER_ACK_HOURS", default: "Built-in default" } as const;

function Section({ id, title, description, group, sla, sp, action }: { id: string; title: string; description: string; group: SlaGroup; sla: SlaResolved; sp: SP; action: (f: FormData) => Promise<void> }) {
  return (
    <section className="card" style={{ marginTop: "1.25rem" }} aria-labelledby={id}>
      <div className="card-head"><h2 id={id}>{title}</h2></div>
      <div className="card-body">
        <p className="muted" style={{ marginTop: 0 }}>{description}</p>
        <form action={action} className="form-narrow">
          {fieldsOf(group).map((f: SlaField) => {
            const m = SLA_FIELDS[f];
            const echoed = param(sp[f], 6);
            return (
              <Field key={f} id={f} label={`${m.label} (${m.unit})`} hint={`${m.hint} Now ${formatLimit(sla.values[f], m.unit)}. ${SOURCE_NOTE[sla.source[f]]}.`}>
                <input id={f} name={f} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4} required autoComplete="off"
                  defaultValue={echoed || String(sla.values[f])} aria-describedby={`${f}-hint`} />
              </Field>
            );
          })}
          <div className="btn-row"><SubmitButton pendingLabel="Saving…"><Save className="ic" aria-hidden="true" />Save</SubmitButton></div>
        </form>
      </div>
    </section>
  );
}

/** V3 slice 4.1: the head of Sales sets the deal limit, the head of Technology the delivery limits. Anyone else is sent home. */
export default async function TimeLimits(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const deals = can(user, "sales.sla.manage");
  const delivery = can(user, "tech.sla.manage");
  if (!deals && !delivery) redirect("/");
  const sla = await loadSla();
  return (
    <Shell>
      <PageHeader title="Time limits" description="How long work may wait before it is shown as stalled or not acknowledged. These limits change what people see on Home, the pipeline and the handover lists. They do not notify anyone yet." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {deals && <Section id="sla-deals" title="Deals" description="Set by the head of Sales & Marketing. The clock is the deal's last activity: a stage change, a logged interaction or a follow-up." group="deals" sla={sla} sp={searchParams} action={saveDealLimits} />}
      {delivery && <Section id="sla-delivery" title="Delivery" description="Set by the head of Technology." group="delivery" sla={sla} sp={searchParams} action={saveDeliveryLimits} />}
    </Shell>
  );
}
