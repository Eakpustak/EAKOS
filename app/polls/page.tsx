import { Vote } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { fmtDate, todayStr } from "@/lib/tasks";
import { MAX_OPTIONS, canSeeResults, isOpen, tally } from "@/lib/polls";
import { closePoll, createPoll, vote } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Polls" };

/** Company polls: everyone may vote; results follow lib/polls.ts canSeeResults. Voter names are shown only on named polls, only to the creator. */
export default async function Polls(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const now = new Date();
  const manage = can(user, "content.polls.manage");
  const polls = await db.poll.findMany({
    orderBy: [{ closesAt: "desc" }], take: 40,
    include: { options: { orderBy: { position: "asc" }, select: { id: true, label: true } }, createdBy: { select: { displayName: true } } },
  });
  const ids = polls.map((p) => p.id);
  const [mine, counts] = await Promise.all([
    db.pollVote.findMany({ where: { userId: user.id, pollId: { in: ids } }, select: { pollId: true, optionId: true } }),
    db.pollVote.groupBy({ by: ["optionId"], where: { pollId: { in: ids } }, _count: { _all: true } }),
  ]);
  const myVote = new Map(mine.map((v) => [v.pollId, v.optionId]));
  const countMap = new Map(counts.map((c) => [c.optionId, c._count._all]));
  // Named polls: the creator sees who chose what.
  const namedOwn = polls.filter((p) => !p.anonymous && p.createdById === user.id).map((p) => p.id);
  const names = namedOwn.length ? await db.pollVote.findMany({ where: { pollId: { in: namedOwn } }, select: { optionId: true, user: { select: { displayName: true } } } }) : [];
  const namesByOption = new Map<string, string[]>();
  for (const n of names) namesByOption.set(n.optionId, [...(namesByOption.get(n.optionId) ?? []), n.user.displayName]);
  return (
    <Shell>
      <PageHeader title="Polls" description="Quick questions for the whole company. One vote each; votes cannot be changed." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="layout-2">
        <div className="stack">
          {polls.length === 0 && <div className="table-wrap"><EmptyState icon={Vote} title="No polls yet">{manage ? "Ask the company something with the form." : "Polls appear here when someone asks a question."}</EmptyState></div>}
          {polls.map((p) => {
            const open = isOpen(p, now);
            const voted = myVote.get(p.id);
            const show = canSeeResults(p, user.id, !!voted, now);
            const rows = tally(p.options, new Map(p.options.map((o) => [o.id, countMap.get(o.id) ?? 0])));
            const total = rows.reduce((a, r) => a + r.votes, 0);
            return (
              <section key={p.id} className="card"><div className="card-body stack">
                <h2>{p.question}</h2>
                <p className="muted">{p.createdBy.displayName} · {open ? `closes ${fmtDate(p.closesAt)}` : "closed"} · {p.anonymous ? "anonymous" : "named (the creator sees who voted for what)"} · {total} vote{total === 1 ? "" : "s"}</p>
                {open && !voted ? (
                  <form action={vote} className="stack">
                    <input type="hidden" name="pollId" value={p.id} />
                    <fieldset className="radio-list"><legend className="sr-only">{p.question}</legend>
                      {p.options.map((o) => <label key={o.id}><input type="radio" name="optionId" value={o.id} required /> {o.label}</label>)}
                    </fieldset>
                    <div className="btn-row"><SubmitButton>Vote</SubmitButton></div>
                  </form>
                ) : show ? (
                  <ul className="list">
                    {rows.map((r) => (
                      <li key={r.id}><div className="grow"><b>{r.label}</b>{voted === r.id && <span className="muted"> · your vote</span>}
                        <span className="sub-line"><span className="bar" style={{ display: "inline-block", width: `${Math.max(r.pct, 1)}%`, height: ".45rem", background: "var(--accent)", borderRadius: 4, verticalAlign: "middle" }} aria-hidden="true" /> {r.pct}% ({r.votes})</span>
                        {namesByOption.get(r.id) && <span className="sub-line muted">{namesByOption.get(r.id)!.join(", ")}</span>}
                      </div></li>
                    ))}
                  </ul>
                ) : <p className="muted">{voted ? "Thanks for voting. Results are shown when the poll closes." : "This poll closed before you voted."}</p>}
                {open && p.createdById === user.id && <form action={closePoll}><input type="hidden" name="pollId" value={p.id} /><ConfirmSubmit label="Close now" title="Close this poll?" message="Nobody can vote after it closes." confirmLabel="Close poll" /></form>}
              </div></section>
            );
          })}
        </div>
        {manage && (
          <aside className="stack">
            <section className="card"><div className="card-body">
              <h2>New poll</h2>
              <form action={createPoll} className="stack">
                <Field id="question" label="Question" required><input id="question" name="question" maxLength={300} required /></Field>
                <Field id="options" label="Options" required hint={`One per line, 2 to ${MAX_OPTIONS}.`}><textarea id="options" name="options" rows={4} required /></Field>
                <Field id="closesOn" label="Closes on" required><input id="closesOn" name="closesOn" type="date" min={todayStr()} required /></Field>
                <label className="check"><input type="checkbox" name="anonymous" defaultChecked /> Anonymous</label>
                <label className="check"><input type="checkbox" name="showResults" defaultChecked /> Show results to people who voted before it closes</label>
                <div className="btn-row"><SubmitButton>Publish poll</SubmitButton></div>
              </form>
            </div></section>
          </aside>
        )}
      </div>
    </Shell>
  );
}
