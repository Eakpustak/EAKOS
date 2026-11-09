import { fmtDateTime } from "./tasks";
import { deployStateLabel, shortSha } from "./github";

export type ReleaseRow = { id: string; tag: string; name: string | null; htmlUrl: string; prerelease: boolean; publishedAt: Date; repo?: string };

/** Links go to GitHub, which stays the source of truth for the notes. External links open in a new tab without a referrer. */
export function GithubReleaseList({ rows, empty }: { rows: ReleaseRow[]; empty: string }) {
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="plain">
      {rows.map((r) => (
        <li key={r.id}>
          <a href={r.htmlUrl} target="_blank" rel="noopener noreferrer"><b>{r.tag}</b>{r.name ? ` · ${r.name}` : ""}</a>
          {r.prerelease && <> <span className="badge lv-in_progress">Pre-release</span></>}
          {r.repo && <span className="muted"> · {r.repo}</span>} <span className="muted num">{fmtDateTime(r.publishedAt)}</span>
        </li>
      ))}
    </ul>
  );
}

export type ActivityRow = { id: string; kind: string; ref: string | null; sha: string | null; summary: string | null; actorLogin: string | null; environment: string | null; state: string | null; occurredAt: Date };

export function GithubActivityList({ rows, repoUrl }: { rows: ActivityRow[]; repoUrl: string }) {
  if (rows.length === 0) return <p className="muted">No activity received yet.</p>;
  return (
    <ol className="timeline">
      {rows.map((a) => (
        <li key={a.id}>
          {a.kind === "PUSH"
            ? <><b>Push</b> to {a.ref}{a.sha && <> · <a href={`${repoUrl}/commit/${a.sha}`} target="_blank" rel="noopener noreferrer"><code>{shortSha(a.sha)}</code></a></>}</>
            : <><b>Deployment {deployStateLabel(a.state).toLowerCase()}</b>{a.environment && ` · ${a.environment}`}{a.sha && <> · <code>{shortSha(a.sha)}</code></>}</>}
          {" "}<span className="muted num">{fmtDateTime(a.occurredAt)}</span>{a.actorLogin && <span className="muted"> · {a.actorLogin}</span>}
          {a.summary && <div className="muted">“{a.summary}”</div>}
        </li>
      ))}
    </ol>
  );
}
