"use client";
import { startTransition, useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { FormPendingContext, SubmitButton } from "@/lib/submit-button";
import { EMPTY_RESULT, type ImportKind, type ImportResult } from "@/lib/csv-import";

/** Upload + result for one import kind. The result stays on the page; nothing is put in the URL. */
export function ImportForm({ kind, action, noun }: { kind: ImportKind; action: (p: ImportResult, f: FormData) => Promise<ImportResult>; noun: string }) {
  const [r, formAction, pending] = useActionState(action, EMPTY_RESULT);
  return (
    // Dispatched by hand so React 19 keeps the chosen file after "Check only" (see FormPendingContext).
    <FormPendingContext.Provider value={pending}>
    <form action={formAction} className="stack" onSubmit={(e) => {
      e.preventDefault();
      if (pending) return;
      const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
      startTransition(() => formAction(data));
    }}>
      <input type="hidden" name="kind" value={kind} />
      <label className="sr-only" htmlFor={`csv-${kind}`}>CSV file</label>
      <input id={`csv-${kind}`} type="file" name="file" accept=".csv,text/csv" required />
      <label className="check"><input type="checkbox" name="checkOnly" defaultChecked /> Check only (create nothing)</label>
      <div className="btn-row"><SubmitButton>Upload</SubmitButton><a className="btn ghost" href={`/api/import-template/${kind}`}>Download template</a></div>
      {r.done && r.errors.length > 0 && (
        <div className="alert err" role="alert">
          <AlertCircle className="ic" aria-hidden="true" />
          <div><b>Nothing was imported.</b> Fix these and upload again:<ul>{r.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>
        </div>
      )}
      {r.done && r.errors.length === 0 && (
        <div className="alert ok" role="status">
          <CheckCircle2 className="ic" aria-hidden="true" />
          <span>{r.checkOnly ? `All ${r.rows} rows are fine. Untick "Check only" and upload again to create them.` : `${r.created} ${noun} created.`}</span>
        </div>
      )}
      {r.done && r.ignored.length > 0 && <p className="muted">Columns ignored: {r.ignored.join(", ")}.</p>}
    </form>
    </FormPendingContext.Provider>
  );
}
