import { AlertTriangle, CheckCircle2, PlugZap, RotateCw, Terminal } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { ConfirmSubmit } from "@/lib/confirm";
import { db } from "@/lib/db";
import { deliveryOverview } from "@/lib/delivery-server";
import { loadDiscordConfig } from "@/lib/discord-api";
import { loadInteractionConfig } from "@/lib/discord-interactions";
import { discordJobOn } from "@/lib/discord-worker";
import { SubmitButton } from "@/lib/submit-button";
import { Flash } from "@/lib/task-ui";
import { fmtDateTime } from "@/lib/tasks";
import { Alert, PageHeader } from "@/lib/ui";
import { checkDiscord, registerDiscordCommands, retryDiscordDelivery, unlinkPerson } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Discord" };

const On = ({ on, yes = "On", no = "Off" }: { on: boolean; yes?: string; no?: string }) => <span className={on ? "badge ok" : "badge off"}>{on ? yes : no}</span>;

export default async function DiscordSettings(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  // Only whether each part is set. The values themselves never reach a page.
  const cfg = loadDiscordConfig();
  const ready = cfg !== null, commands = loadInteractionConfig() !== null, messages = discordJobOn();
  const [links, stats] = await Promise.all([
    db.discordUserLink.findMany({ orderBy: { linkedAt: "desc" }, take: 200, select: { userId: true, discordName: true, linkedAt: true, dmEnabled: true, user: { select: { displayName: true } } } }),
    deliveryOverview("DISCORD_DM"),
  ]);

  return (
    <Shell>
      <PageHeader
        title="Discord"
        crumbs={[{ label: "Administration" }, { label: "Discord" }]}
        description="People who link their account can get their notifications as private messages and use a few commands. Being on Discord never gives anyone extra access."
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="setup-h">
            <div className="card-head"><h2 id="setup-h">Connection</h2><On on={ready} yes="Set up" no="Not set up" /></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Account linking</dt><dd><On on={ready} /></dd></div>
                <div><dt>Private messages</dt><dd><On on={messages} /></dd></div>
                <div><dt>Commands and buttons</dt><dd><On on={commands} /></dd></div>
                {cfg && <div><dt>Address for the Discord app</dt><dd><code>{cfg.base}/api/discord/interactions</code></dd></div>}
              </dl>
              {!ready && (
                <Alert kind="info">
                  Fill in <code>DISCORD_APPLICATION_ID</code>, <code>DISCORD_CLIENT_SECRET</code>, <code>DISCORD_BOT_TOKEN</code> and <code>DISCORD_GUILD_ID</code> in <code>.env</code> on the server, then restart. The steps are in DEPLOY.md. Try it with a test server first.
                </Alert>
              )}
              {ready && !messages && <p className="hint">Private messages start after <code>DISCORD_JOB=on</code> and a restart.</p>}
              {ready && !commands && <p className="hint">Commands need <code>DISCORD_PUBLIC_KEY</code> and a restart.</p>}
              <div className="btn-row">
                <form action={checkDiscord}><SubmitButton className="quiet" disabled={!ready} pendingLabel="Checking…"><PlugZap className="ic" aria-hidden="true" />Check connection</SubmitButton></form>
                <form action={registerDiscordCommands}><SubmitButton className="quiet" disabled={!commands} pendingLabel="Adding…"><Terminal className="ic" aria-hidden="true" />Add or update commands</SubmitButton></form>
              </div>
            </div>
          </section>

          <section className="card" aria-labelledby="fail-h">
            <div className="card-head"><h2 id="fail-h">Messages that could not be sent</h2></div>
            {stats.failed.length === 0 ? (
              <div className="card-body"><span className="inline-ic"><CheckCircle2 className="ic" aria-hidden="true" /> Nothing has failed.</span></div>
            ) : (
              <ul className="list">
                {stats.failed.map((f) => (
                  <li key={f.id}>
                    <span className="ico"><AlertTriangle className="ic" aria-hidden="true" /></span>
                    <div className="grow">
                      <b>{f.notification.user.displayName}</b>
                      <span className="sub-line muted"><time dateTime={f.createdAt.toISOString()}>{fmtDateTime(f.createdAt)}</time> · {f.attempts} {f.attempts === 1 ? "try" : "tries"} · {f.lastError ?? "Unknown problem"}</span>
                    </div>
                    <form action={retryDiscordDelivery}><input type="hidden" name="id" value={f.id} /><SubmitButton className="quiet sm"><RotateCw className="ic" aria-hidden="true" />Try again</SubmitButton></form>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="stack" aria-label="Discord summary">
          <section className="card" aria-labelledby="q-h">
            <div className="card-head"><h2 id="q-h">Private messages</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Waiting</dt><dd className="num">{stats.waiting}</dd></div>
                <div><dt>Sent in the last 24 hours</dt><dd className="num">{stats.sent24h}</dd></div>
                {stats.oldest && <div><dt>Waiting longest since</dt><dd>{fmtDateTime(stats.oldest.queuedAt)}{stats.oldest.lastError ? ` (${stats.oldest.lastError})` : ""}</dd></div>}
              </dl>
              <p className="hint">Leave, pay, HR and money messages never contain details. Account security is never sent to Discord.</p>
            </div>
          </section>
          <section className="card" aria-labelledby="links-h">
            <div className="card-head"><h2 id="links-h">Linked people ({links.length})</h2></div>
            {links.length === 0 ? (
              <div className="card-body"><p className="hint m-0">Nobody yet. People link their own account in Account settings.</p></div>
            ) : (
              <ul className="list">
                {links.map((l) => (
                  <li key={l.userId}>
                    <div className="grow"><b>{l.user.displayName}</b><span className="sub-line muted">{l.discordName} · messages {l.dmEnabled ? "on" : "off"}</span></div>
                    <form action={unlinkPerson}><input type="hidden" name="userId" value={l.userId} />
                      <ConfirmSubmit danger label="Unlink" ariaLabel={`Unlink ${l.user.displayName}`} title={`Unlink ${l.user.displayName}?`} message="They stop getting messages and can no longer use commands. They are told, and can link again." confirmLabel="Unlink" />
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </Shell>
  );
}
