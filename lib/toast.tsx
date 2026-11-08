"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { withoutParams } from "./nav-progress-logic";

const SHOW_MS = 6000;

/** Success message shown as a toast. Removes the one-shot `ok` parameter so a refresh does not replay it. */
export function SuccessToast({ message }: { message: string }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try {
      const clean = withoutParams(window.location.href, ["ok"]);
      if (clean !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, "", clean);
    } catch { /* cosmetic only */ }
    const t = setTimeout(() => setOpen(false), SHOW_MS);
    return () => clearTimeout(t);
  }, []);
  if (!open) return null;
  return (
    <div className="toasts">
      <div className="toast ok" role="status">
        <CheckCircle2 className="ic" aria-hidden="true" />
        <span>{message}</span>
        <button type="button" className="ghost sm toast-x" aria-label="Dismiss message" onClick={() => setOpen(false)}><X className="ic" aria-hidden="true" /></button>
      </div>
    </div>
  );
}
