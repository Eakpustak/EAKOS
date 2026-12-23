import { headers } from "next/headers";
import { Activity, ExternalLink, Save } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Alert, EmptyState, Field, PageHeader } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { can } from "@/lib/permissions";
import { STATUS_URL_KEY, isMixedContent, resolveStatusUrl } from "@/lib/status-page";
import { saveStatusUrl } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Service status" };
type SP = Record<string, string | string[] | undefined>;

/** The company's Uptime Kuma status page, for everyone. The Administrator sets the address. */
export default async function ServiceStatus(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const saved = await db.appSetting.findUnique({ where: { key: STATUS_URL_KEY }, select: { value: true } });
  const url = resolveStatusUrl(saved?.value, process.env.KUMA_STATUS_PAGE_URL);
  const admin = can(user, "admin.status.manage");
  const mixed = url ? isMixedContent((await headers()).get("x-forwarded-proto"), url) : false;
  return (
    <Shell>
      <PageHeader title="Service status" description="Live status of the company's services, from Uptime Kuma. When something goes down, an incident is opened for Technology automatically."
        actions={url && <a className="btn quiet" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="ic" aria-hidden="true" />Open in a new tab</a>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {!url ? (
        <EmptyState icon={Activity} title="No status page yet">
          {admin ? "Paste the address of your Uptime Kuma status page below (Kuma: Status Pages, then open one and copy its address)." : "An administrator has not connected the status page yet."}
        </EmptyState>
      ) : mixed ? (
        <Alert kind="err">This Workspace is served over https, but the status page address starts with http://, so the browser will not show it here. Use the https:// address of Uptime Kuma, or open it in a new tab with the button above.</Alert>
      ) : (
        <iframe title="Uptime Kuma status page" src={url} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          style={{ width: "100%", height: "78vh", minHeight: "28rem", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", background: "var(--surface)" }} />
      )}
      {url && !mixed && <p className="muted" style={{ marginTop: ".6rem" }}>If the box above stays blank, Uptime Kuma or its web server is refusing to be shown inside another page. Use “Open in a new tab”, or allow framing for this site in the proxy in front of Kuma.</p>}
      {admin && (
        <section className="card" style={{ marginTop: "1.25rem" }} aria-labelledby="st-h">
          <div className="card-head"><h2 id="st-h">Status page address</h2></div>
          <div className="card-body">
            <form action={saveStatusUrl} className="form-narrow">
              <Field id="url" label="Uptime Kuma status page address" hint="Example: https://status.example.com/status/company. Leave empty and save to remove it. Do not put a password or token in the address.">
                <input id="url" name="url" type="url" maxLength={300} defaultValue={url ?? ""} placeholder="https://" autoComplete="off" />
              </Field>
              <div className="btn-row"><SubmitButton pendingLabel="Saving…"><Save className="ic" aria-hidden="true" />Save</SubmitButton></div>
            </form>
          </div>
        </section>
      )}
    </Shell>
  );
}
