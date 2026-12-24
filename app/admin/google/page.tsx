import { CheckCircle2, Link2, RotateCw, Unplug } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { describeGoogle } from "@/lib/google-calendar";
import { loadGoogleConfigAsync } from "@/lib/google-config-server";
import { loadOAuthClient } from "@/lib/google-oauth";
import { fmtDateTime } from "@/lib/tasks";
import { Flash } from "@/lib/task-ui";
import { Alert, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { disconnectGoogle, resendFailedMeetings } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google Calendar" };

export default async function GoogleSettings(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const client = loadOAuthClient();
  const [row, active, waiting] = await Promise.all([
    db.googleConnection.findUnique({ where: { id: "default" } }),
    loadGoogleConfigAsync(),
    db.meeting.count({ where: { syncStatus: { in: ["SKIPPED", "FAILED"] } } }),
  ]);
  const d = describeGoogle(active);
  const redirectUri = client?.redirectUri ?? "(set APP_URL first)";

  return (
    <Shell>
      <PageHeader title="Google Calendar" crumbs={[{ label: "Administration" }, { label: "Google Calendar" }]}
        description="One company Google account creates every meeting's calendar event and Google Meet link, and Google emails the invitations. A free Gmail account is enough." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="stack">
        <section className="card" aria-labelledby="g-h">
          <div className="card-head">
            <h2 id="g-h">Connection</h2>
            {row?.status === "CONNECTED" ? <span className="badge ok">Connected</span> : row ? <span className="badge pr-high">Needs reconnecting</span> : d.on ? <span className="badge ok">Set in .env</span> : <span className="badge pr-high">Not connected</span>}
          </div>
          <div className="card-body">
            {row ? (
              <dl className="props">
                <div><dt>Account</dt><dd>{row.accountEmail}</dd></div>
                <div><dt>Connected</dt><dd>{fmtDateTime(row.connectedAt)}</dd></div>
                {row.status !== "CONNECTED" && <div><dt>Problem</dt><dd className="overdue">{row.lastError ?? "Google refused the saved sign-in."}</dd></div>}
              </dl>
            ) : d.on ? (
              <Alert kind="info">Meetings use the account set in <code>.env</code> ({d.calendarUser}). Connect one here to manage it from the portal instead.</Alert>
            ) : (
              <Alert kind="info">No Google account is connected yet. Meetings are saved in the portal, with no Meet link or invitations.</Alert>
            )}
            {!client && (
              <Alert kind="info">
                Before connecting, add <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code> and <code>APP_URL</code> to <code>.env</code> and restart (steps in DEPLOY.md). Use this redirect URI in Google Cloud: <code>{redirectUri}</code>
              </Alert>
            )}
            <div className="btn-row">
              <a className={`btn${client ? "" : " ghost"}`} href={client ? "/api/google/connect" : undefined} aria-disabled={!client}><Link2 className="ic" aria-hidden="true" />{row ? "Reconnect Google account" : "Connect Google account"}</a>
              {row && <form action={disconnectGoogle}><SubmitButton className="btn ghost"><Unplug className="ic" aria-hidden="true" />Disconnect</SubmitButton></form>}
              <form action={resendFailedMeetings}><SubmitButton className="btn ghost" disabled={waiting === 0}><RotateCw className="ic" aria-hidden="true" />Send {waiting} waiting meeting(s) to Google</SubmitButton></form>
            </div>
            <p className="sub-line"><CheckCircle2 className="ic" aria-hidden="true" /> The refresh token is stored encrypted on the server and never sent to the browser.</p>
          </div>
        </section>
      </div>
    </Shell>
  );
}
