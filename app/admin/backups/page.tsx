import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { Alert, PageHeader } from "@/lib/ui";
import { readBackupStatus } from "@/lib/backup-read";
import { ERROR_LABEL, STALE_HOURS, ageText, assessBackup, formatBytes, type BackupPart } from "@/lib/backup-status";

export const dynamic = "force-dynamic";
export const metadata = { title: "Backups" };

function PartCard({ title, part, now }: { title: string; part: BackupPart; now: number }) {
  const good = part.lastGoodAt > 0;
  return (
    <section className="card" aria-label={title}>
      <div className="card-head">
        <h2>{title}</h2>
        {part.ok ? <span className="badge ok">Last run verified</span> : <span className="badge pr-high">Last run failed</span>}
      </div>
      <div className="card-body">
        <dl className="props">
          <div><dt>Newest verified backup</dt><dd>{good ? <>{part.lastGoodFile} <span className="sub-line">{ageText(now, part.lastGoodAt * 1000)}</span></> : <span className="overdue">None on disk</span>}</dd></div>
          <div><dt>Size of the last run</dt><dd>{part.ok ? formatBytes(part.bytes) : "Nothing stored"}</dd></div>
          <div><dt>Verified backups kept</dt><dd>{part.kept}</dd></div>
          {!part.ok && <div><dt>What went wrong</dt><dd>{ERROR_LABEL[part.error ?? "unknown"] ?? ERROR_LABEL.unknown}</dd></div>}
        </dl>
      </div>
    </section>
  );
}

export default async function Backups() {
  await requireAdmin();
  const { status, state } = readBackupStatus();
  const now = Date.now();
  const verdict = assessBackup(status, new Date(now));
  return (
    <Shell>
      <PageHeader title="Backups" crumbs={[{ label: "Administration" }, { label: "Backups" }]}
        description="Whether last night's backup of the database and the employee documents worked. Read-only: it reports, it does not start, delete or restore anything." />

      {verdict.level === "ok" && <Alert kind="ok">Both backups are verified and recent (within {STALE_HOURS} hours).</Alert>}
      {verdict.level === "unknown" && (
        <Alert kind="info">{state === "unreadable" ? "The backup status file exists but could not be read. Treat backups as unconfirmed until it is fixed." : verdict.reasons[0]}</Alert>
      )}
      {(verdict.level === "problem" || verdict.level === "warning") && (
        <>
          <Alert kind="err">{verdict.level === "problem" ? "Backups need attention." : "Check this."}</Alert>
          <ul className="alert-list">{verdict.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </>
      )}

      {status && (
        <>
          <p className="muted">Backup service last ran {ageText(now, Date.parse(status.runAt))}. Newest {status.keep} verified files of each kind are kept; older ones are removed only after a new verified file exists.</p>
          <div className="layout-2">
            <PartCard title="Database" part={status.database} now={now} />
            <PartCard title="Employee documents" part={status.documents} now={now} />
          </div>
        </>
      )}

      <section className="card" aria-labelledby="bk-help">
        <div className="card-head"><h2 id="bk-help">What this does not cover</h2></div>
        <div className="card-body">
          <ul>
            <li>Copies kept off the server. Backups on the same disk do not survive losing the disk: copy the <code>backups</code> folder elsewhere.</li>
            <li>Proof that a backup restores. Run <code>./verify-restore.sh</code> on the server (it loads a dump into a scratch database and drops it) at least monthly.</li>
            <li>Restoring. It replaces the whole database, so it stays a command on the server: <code>./restore.sh</code>. The steps are in <code>docs/RECOVERY.md</code>.</li>
            <li>The <code>.env</code> file (passwords and secrets). It is not in any backup; keep a copy in a password manager.</li>
          </ul>
        </div>
      </section>
    </Shell>
  );
}
