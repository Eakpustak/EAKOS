import Link from "next/link";
import { redirect } from "next/navigation";
import { ExternalLink, Pencil } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";
import { ContentStatusBadge, ContentTypeBadge, hostOf } from "@/lib/hub-ui";
import { HUB_UNAVAILABLE, audienceLabel, availableContentActions, canEditItem, canReadItem, safeHttpUrl, splitParagraphs, type ContentAction } from "@/lib/hub";
import { canAskToConfirm, mustConfirm } from "@/lib/content-ack";
import { readReport } from "@/lib/services/content";
import { actOnContent, askContentConfirmation, confirmContentRead, stopContentConfirmation } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hub item" };
const ACTION_LABEL: Record<ContentAction, string> = { publish: "Publish", unpublish: "Unpublish", archive: "Archive", restore: "Restore to draft" };

export default async function HubItemPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const item = await db.contentItem.findUnique({
    where: { id: params.id },
    include: {
      author: { select: { displayName: true } }, publisher: { select: { displayName: true } },
      audiences: { select: { departmentId: true, department: { select: { name: true } } } },
      acknowledgements: { where: { userId: user.id }, orderBy: { version: "desc" }, take: 1, select: { version: true, createdAt: true } },
      versions: { orderBy: { version: "desc" }, take: 20, select: { id: true, version: true, createdAt: true, editedBy: { select: { displayName: true } } } },
    },
  });
  const hub = item && { status: item.status, authorId: item.authorId, audienceScope: item.audienceScope, audienceDepartmentIds: item.audiences.map((a) => a.departmentId) };
  // "Missing" and "not for you" look the same, so ids cannot be probed.
  if (!item || !hub || !canReadItem(user, hub)) redirect(`/hub?error=${encodeURIComponent(HUB_UNAVAILABLE)}`);
  const actions = availableContentActions(user, hub);
  const canEdit = canEditItem(user, hub);
  const mine = item.acknowledgements[0] ?? null;
  const toConfirm = mustConfirm(user, { ...hub, version: item.version, ackFromVersion: item.ackFromVersion }, mine?.version ?? null);
  const mayAsk = canAskToConfirm(user, hub);
  const report = mayAsk ? await readReport(user, item.id) : null;
  const link = safeHttpUrl(item.resourceUrl ?? "");
  const paragraphs = splitParagraphs(item.body);
  return (
    <Shell>
      <PageHeader title={item.title} crumbs={[{ label: "Company hub", href: "/hub" }, { label: item.title }]}
        actions={canEdit && <Link className="btn ghost" href={`/hub/${item.id}/edit`}><Pencil className="ic" aria-hidden="true" />Edit</Link>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <article className="card"><div className="card-body">
        <p className="meta"><ContentTypeBadge type={item.type} /> <ContentStatusBadge status={item.status} /> <span className="muted">For {audienceLabel(item.audienceScope, item.audiences.map((a) => a.department.name))}</span></p>
        <p className="muted">By {item.author.displayName}{item.publishedAt ? ` · Published ${fmtDateTime(item.publishedAt)}${item.publisher ? ` by ${item.publisher.displayName}` : ""}` : ` · Updated ${fmtDateTime(item.updatedAt)}`} · Version {item.version}</p>
        {paragraphs.map((p, i) => <p className="pre-line" key={i}>{p}</p>)}
        {link && <p><a className="btn ghost" href={link} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink className="ic" aria-hidden="true" />Open {hostOf(link) ?? "link"}</a></p>}
        {paragraphs.length === 0 && !link && <p className="muted">This item has no content yet.</p>}
      </div></article>
      {toConfirm ? (
        <section className="card next-action mt-4" aria-labelledby="confirm-h"><div className="card-body">
          <div className="grow"><b id="confirm-h">Have you read this?</b><span className="sub-line muted">You are asked to confirm that you have read version {item.version}.</span></div>
          <form action={confirmContentRead}><input type="hidden" name="contentId" value={item.id} /><input type="hidden" name="version" value={item.version} /><SubmitButton>I have read it</SubmitButton></form>
        </div></section>
      ) : mine && <p className="hint">You confirmed version {mine.version} on {fmtDateTime(mine.createdAt)}.</p>}
      {mayAsk && (
        <section className="card mt-4" aria-labelledby="read-h">
          <div className="card-head"><h2 id="read-h">Confirmations</h2></div>
          <div className="card-body">
            {report ? (
              <>
                <p>{report.total - report.waiting.length} of {report.total} have confirmed{item.ackFromVersion === item.version ? "" : ` version ${item.ackFromVersion} or later`}.</p>
                {report.waiting.length > 0 && <details className="more"><summary>Still waiting for {report.waiting.length}</summary><p className="muted">{report.waiting.join(", ")}</p></details>}
              </>
            ) : <p className="hint m-0">Nobody is asked to confirm this item. Ask when people must have read it, a policy for example.</p>}
            <div className="btn-row mt-3">
              {item.ackFromVersion !== item.version && <form action={askContentConfirmation}><input type="hidden" name="contentId" value={item.id} /><SubmitButton className="quiet">{report ? `Ask again for version ${item.version}` : "Ask people to confirm"}</SubmitButton></form>}
              {report && <form action={stopContentConfirmation}><input type="hidden" name="contentId" value={item.id} /><SubmitButton className="quiet">Stop asking</SubmitButton></form>}
            </div>
          </div>
        </section>
      )}
      {actions.length > 0 && (
        <div className="btn-row mt-4">
          {actions.map((a) => (
            <form key={a} action={actOnContent}>
              <input type="hidden" name="contentId" value={item.id} /><input type="hidden" name="action" value={a} />
              {a === "publish" || a === "restore" ? <SubmitButton className="btn">{ACTION_LABEL[a]}</SubmitButton> : <ConfirmSubmit label={ACTION_LABEL[a]} title={`${ACTION_LABEL[a]} this item?`} message={a === "archive" ? "Archiving hides it from its audience. History is kept." : "Unpublishing turns it back into a draft that its audience can no longer see."} confirmLabel={ACTION_LABEL[a]} />}
            </form>
          ))}
        </div>
      )}
      {canEdit && item.versions.length > 0 && (
        <section className="section" aria-labelledby="hist">
          <div className="section-head"><h2 id="hist">History</h2></div>
          <div className="table-wrap"><ul className="list">
            {item.versions.map((v) => <li key={v.id}><div className="grow"><b>Version {v.version}</b><span className="sub-line muted">{v.editedBy.displayName} · {fmtDateTime(v.createdAt)}</span></div></li>)}
          </ul></div>
        </section>
      )}
    </Shell>
  );
}
