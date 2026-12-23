import { AlertTriangle, CheckCircle2, MailCheck, MailWarning, RotateCw, Send } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { appBaseUrl, describeSmtp, loadSmtpConfig } from "@/lib/mail";
import { emailQueueStats } from "@/lib/notification-email";
import { fmtDateTime } from "@/lib/tasks";
import { Flash } from "@/lib/task-ui";
import { Alert, PageHeader } from "@/lib/ui";
import { retryFailedEmails, sendTestEmail } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email notifications" };

export default async function EmailSettings(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const admin = await requireAdmin();
  const cfg = loadSmtpConfig();
  const info = describeSmtp(cfg);
  const base = appBaseUrl();
  const [stats, failures, optedOut] = await Promise.all([
    emailQueueStats(),
    db.notification.findMany({
      where: { emailStatus: "FAILED" }, orderBy: { createdAt: "desc" }, take: 10,
      select: { id: true, createdAt: true, emailError: true, emailAttempts: true, user: { select: { displayName: true, email: true } } },
    }),
    db.user.count({ where: { status: "ACTIVE", emailNotifications: false } }),
  ]);

  return (
    <Shell>
      <PageHeader
        title="Email notifications"
        crumbs={[{ label: "Administration" }, { label: "Email" }]}
        description="Every in-app notification is also emailed to the person it is for, unless they turned that off. Emails contain a generic message and a link, never the item itself."
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="smtp-h">
            <div className="card-head">
              <h2 id="smtp-h">SMTP server</h2>
              {info ? <span className="badge ok">Configured</span> : <span className="badge pr-high">Not configured</span>}
            </div>
            <div className="card-body">
              {info ? (
                <dl className="props">
                  <div><dt>Server</dt><dd>{info.host}:{info.port}</dd></div>
                  <div><dt>Security</dt><dd>{info.security}</dd></div>
                  <div><dt>Sign-in</dt><dd>{info.auth}</dd></div>
                  <div><dt>Sent from</dt><dd>{info.from}</dd></div>
                  <div><dt>Links in emails point to</dt><dd>{base || <span className="overdue">Not set (set APP_URL): emails will have no links</span>}</dd></div>
                </dl>
              ) : (
                <Alert kind="info">
                  Add these to <code>.env</code> on the server, then run <code>docker compose up -d</code>: <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>, <code>SMTP_FROM</code> (and <code>SMTP_SECURE=true</code> for port 465). Settings are read from the environment so the password is never stored in the database.
                </Alert>
              )}
              <form action={sendTestEmail} className="btn-row">
                <SubmitButton  disabled={!info}><Send className="ic" aria-hidden="true" />Send test email to {admin.email}</SubmitButton>
              </form>
            </div>
          </section>

          <section className="card" aria-labelledby="fail-h">
            <div className="card-head">
              <h2 id="fail-h">Emails that could not be sent</h2>
              {failures.length > 0 && (
                <form action={retryFailedEmails}><SubmitButton className="quiet sm"><RotateCw className="ic" aria-hidden="true" />Retry failed</SubmitButton></form>
              )}
            </div>
            {failures.length === 0 ? (
              <div className="card-body"><span className="inline-ic"><CheckCircle2 className="ic" aria-hidden="true" /> Nothing has failed.</span></div>
            ) : (
              <ul className="list">
                {failures.map((f) => (
                  <li key={f.id}>
                    <span className="ico"><AlertTriangle className="ic" aria-hidden="true" /></span>
                    <div className="grow">
                      <b>{f.user.displayName}</b> <span className="muted">{f.user.email}</span>
                      <span className="sub-line muted"><time dateTime={f.createdAt.toISOString()}>{fmtDateTime(f.createdAt)}</time> · {f.emailAttempts} attempt{f.emailAttempts === 1 ? "" : "s"} · {f.emailError ?? "Unknown error"}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="stack" aria-label="Email activity">
          <div className="stats one-col">
            <div className="stat"><div className="stat-top">Waiting to send<MailCheck className="ic" aria-hidden="true" /></div><span className="stat-num">{stats.pending}</span><span className="stat-note">Checked every 15 seconds</span></div>
            <div className="stat"><div className="stat-top">Sent, last 24 hours<MailCheck className="ic" aria-hidden="true" /></div><span className="stat-num">{stats.sent24h}</span></div>
            <div className={`stat${stats.failed24h ? " bad" : ""}`}><div className="stat-top">Failed, last 24 hours<MailWarning className="ic" aria-hidden="true" /></div><span className="stat-num">{stats.failed24h}</span><span className="stat-note">Retried 5 times before giving up</span></div>
          </div>
          <p className="muted">{optedOut === 0 ? "Everyone has email notifications on." : `${optedOut} active ${optedOut === 1 ? "person has" : "people have"} turned email notifications off.`}</p>
        </aside>
      </div>
    </Shell>
  );
}
