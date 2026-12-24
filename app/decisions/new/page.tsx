import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { ActionForm } from "@/lib/action-form";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { decisionPlaceLabel, MAX_DECISION_TEXT, MAX_DECISION_TITLE, visibleDecisionWhere } from "@/lib/decisions";
import { param } from "@/lib/list-ui";
import { visibleMeetingWhere } from "@/lib/meetings";
import { decisionPlaces } from "@/lib/services/decisions";
import { SubmitButton } from "@/lib/submit-button";
import { todayStr } from "@/lib/tasks";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { saveDecision } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Record a decision" };

export default async function NewDecision(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const replacesId = param(searchParams.replaces, 60), meetingId = param(searchParams.meetingId, 60), wanted = param(searchParams.place, 80);
  const [places, old, meeting] = await Promise.all([
    decisionPlaces(user),
    replacesId ? db.decision.findFirst({ where: { AND: [{ id: replacesId }, visibleDecisionWhere(user)] }, include: { department: { select: { name: true } }, project: { select: { name: true } } } }) : null,
    meetingId ? db.meeting.findFirst({ where: { AND: [{ id: meetingId }, visibleMeetingWhere(user)] }, select: { id: true, title: true } }) : null,
  ]);
  if ((replacesId && !old) || (!old && places.length === 0)) redirect("/decisions");
  return (
    <Shell>
      <PageHeader title={old ? "Replace a decision" : "Record a decision"} crumbs={[{ label: "Decisions", href: "/decisions" }, { label: old ? "Replace" : "New" }]}
        description="It cannot be edited afterwards, so read it once more before saving. If it changes later, replace it with a new one." />
      {old && <Alert kind="info">{`Replaces: ${old.title} (${decisionPlaceLabel(old)})`}</Alert>}
      <ActionForm action={saveDecision} className="panel form-narrow">
        <input type="hidden" name="clientToken" value={randomUUID()} />
        {old && <input type="hidden" name="replacesId" value={old.id} />}
        {meeting && <input type="hidden" name="meetingId" value={meeting.id} />}
        <div className="form-grid">
          <div className="full"><Field id="title" label="Title" required><input id="title" name="title" maxLength={MAX_DECISION_TITLE} required defaultValue={old?.title ?? ""} /></Field></div>
          <div className="full"><Field id="decision" label="What was decided" required><textarea id="decision" name="decision" rows={4} maxLength={MAX_DECISION_TEXT} required /></Field></div>
          <div className="full"><Field id="context" label="Why" hint="The reasons, and what else was considered."><textarea id="context" name="context" rows={4} maxLength={MAX_DECISION_TEXT} /></Field></div>
          {!old && <Field id="place" label="For" required hint="Everyone there can read it."><select id="place" name="place" required defaultValue={places.length === 1 ? places[0].value : places.find((p) => p.value === wanted)?.value ?? ""}>{places.length > 1 && <option value="">Choose</option>}{places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></Field>}
          <Field id="decidedOn" label="Decided on" required><input id="decidedOn" name="decidedOn" type="date" max={todayStr()} defaultValue={todayStr()} required /></Field>
        </div>
        {meeting && <p className="hint">From the meeting: {meeting.title}. Only people who were invited see the meeting.</p>}
        <div className="btn-row"><SubmitButton>Save decision</SubmitButton><Link className="btn ghost" href="/decisions">Cancel</Link></div>
      </ActionForm>
    </Shell>
  );
}
