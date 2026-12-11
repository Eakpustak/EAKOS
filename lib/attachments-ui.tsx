import { Paperclip } from "lucide-react";
import { SubmitButton } from "./submit-button";
import { ConfirmSubmit } from "./confirm";
import { fmtDateTime } from "./tasks";
import { MAX_PER_PARENT, canRemoveAttachment, sizeLabel, type ParentType } from "./attachments";
import { listAttachments } from "./attachments-server";
import { removeAttachment, uploadAttachment } from "../app/attachments/actions";

/**
 * Files card for an item page. Call it only AFTER the page has checked the person may open the item: it lists without re-checking.
 * `status` is the item's status, for the removal rule on expenses and purchases.
 */
export async function AttachmentsCard({ type, id, userId, status }: { type: ParentType; id: string; userId: string; status: string | null }) {
  const files = await listAttachments(type, id);
  return (
    <section className="card"><div className="card-body">
      <h2><Paperclip className="ic" aria-hidden="true" /> Files</h2>
      <ul className="list">
        {files.map((f) => (
          <li key={f.id}>
            <div className="grow">
              {/* Plain anchors: downloads must not be prefetched. */}
              <a href={`/api/attachments/${f.id}`}>{f.fileName}</a>
              {" · "}<a className="muted" href={`/api/attachments/${f.id}?inline=1`} target="_blank" rel="noopener noreferrer">view</a>
              <span className="sub-line muted">{sizeLabel(f.sizeBytes)} · {f.uploadedBy.displayName} · {fmtDateTime(f.createdAt)}</span>
            </div>
            {canRemoveAttachment(userId, f, status) && (
              <form action={removeAttachment}>
                <input type="hidden" name="id" value={f.id} />
                <ConfirmSubmit label="Remove" title="Remove this file?" message="The file is deleted for everyone." confirmLabel="Remove" danger />
              </form>
            )}
          </li>
        ))}
        {files.length === 0 && <li className="muted">No files yet.</li>}
      </ul>
      {files.length < MAX_PER_PARENT && (
        <form action={uploadAttachment} className="stack" style={{ marginTop: ".75rem" }}>
          <input type="hidden" name="parentType" value={type} />
          <input type="hidden" name="parentId" value={id} />
          <label className="sr-only" htmlFor={`file-${type}`}>File</label>
          <input id={`file-${type}`} type="file" name="file" required accept="application/pdf,image/png,image/jpeg" />
          <span className="muted">PDF, PNG or JPEG, up to 5 MB. Everyone who can open this item can see it.</span>
          <div className="btn-row"><SubmitButton className="ghost">Attach file</SubmitButton></div>
        </form>
      )}
    </div></section>
  );
}
