import type { Balance } from "./leave-balance";

/** One person's balances for one year, as a compact definition list. Renders nothing when no leave type is defined. */
export function BalanceList({ balances, year, title = "Leave balance" }: { balances: Balance[]; year: number; title?: string }) {
  if (balances.length === 0) return null;
  return (
    <section className="card" aria-labelledby="bal-h">
      <div className="card-head"><h2 id="bal-h">{title} {year}</h2></div>
      <div className="card-body">
        <dl className="props">
          {balances.map((b) => (
            <div key={b.policyId}>
              <dt>{b.name}</dt>
              <dd>
                {b.available === null
                  ? <>No limit <span className="muted">· {b.used} used{b.pending ? `, ${b.pending} pending` : ""}</span></>
                  : <><b className={b.available < 0 ? "overdue" : undefined}>{b.available}</b> of {b.entitled} left
                    <span className="muted"> · {b.used} used{b.pending ? `, ${b.pending} pending` : ""}{b.carried ? `, ${b.carried} carried from ${year - 1}` : ""}{b.adjusted ? `, ${b.adjusted > 0 ? "+" : ""}${b.adjusted} adjusted` : ""}</span></>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
