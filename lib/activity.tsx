"use client";
import { useEffect, useState } from "react";

/**
 * Shows that the app is working, and says so plainly when it is taking long.
 *
 * It watches the browser's own requests for server actions (form submits) and page navigations, so the
 * indicator ends exactly when the work ends and can never be left spinning by a form that forgot to reset.
 *   - a thin progress bar across the top while anything is in flight,
 *   - a spinner on the button that was pressed, which also blocks a second click (no double submit),
 *   - after 8 s a "still working" notice, after 30 s a "taking too long" notice,
 *   - a notice while the device is offline.
 * Background link prefetches are ignored.
 */
const SLOW_MS = 8_000;
const STUCK_MS = 30_000;
const GRACE_MS = 700;   // a pressed button with no request after this long was handled in the browser: release it
const IDLE_MS = 150;    // bridge the gap between a server action finishing and the redirect that follows
const HARD_CAP_MS = 60_000;

function isTracked(input: RequestInfo | URL, init?: RequestInit): boolean {
  let headers: Headers;
  try { headers = new Headers(init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined)); } catch { return false; }
  if (headers.has("next-router-prefetch")) return false;
  return headers.has("next-action") || headers.get("rsc") === "1";
}

export function ActivityIndicator() {
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let inflight = 0;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    let stuckTimer: ReturnType<typeof setTimeout> | undefined;
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    const pressed = new Set<HTMLElement>();
    const locked = new Set<HTMLFormElement>();

    const release = () => {
      pressed.forEach((b) => { b.classList.remove("is-pending"); b.removeAttribute("aria-busy"); });
      locked.forEach((f) => delete f.dataset.submitting);
      pressed.clear(); locked.clear();
    };
    const finish = () => {
      clearTimeout(slowTimer); clearTimeout(stuckTimer); clearTimeout(capTimer);
      setBusy(false); setLevel(0); release();
    };
    const begin = () => {
      clearTimeout(idleTimer);
      if (inflight++ === 0) {
        setBusy(true);
        slowTimer = setTimeout(() => setLevel(1), SLOW_MS);
        stuckTimer = setTimeout(() => setLevel(2), STUCK_MS);
        capTimer = setTimeout(() => { inflight = 0; finish(); }, HARD_CAP_MS);
      }
    };
    const end = () => {
      inflight = Math.max(0, inflight - 1);
      if (inflight === 0) { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (inflight === 0) finish(); }, IDLE_MS); }
    };

    const original = window.fetch;
    const patched: typeof window.fetch = async (input, init) => {
      const track = isTracked(input, init);
      if (track) begin();
      try { return await original(input, init); } finally { if (track) end(); }
    };
    window.fetch = patched;

    const onSubmit = (e: Event) => {
      const form = e.target as HTMLFormElement | null;
      if (!form || form.tagName !== "FORM") return;
      if (form.dataset.submitting) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // already sending: swallow the repeat
      const submitter = (e as SubmitEvent).submitter as HTMLElement | null
        ?? form.querySelector<HTMLElement>('button[type="submit"], button:not([type])');
      form.dataset.submitting = "1"; locked.add(form);
      if (submitter) { submitter.classList.add("is-pending"); submitter.setAttribute("aria-busy", "true"); pressed.add(submitter); }
      // If no tracked request starts, the form was handled in the browser (sign-in, local validation): release it.
      setTimeout(() => { if (inflight === 0) release(); }, GRACE_MS);
    };
    document.addEventListener("submit", onSubmit, true);

    const syncOnline = () => setOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    const onShow = () => { inflight = 0; finish(); };   // back/forward cache restore
    window.addEventListener("pageshow", onShow);

    return () => {
      if (window.fetch === patched) window.fetch = original;
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
      window.removeEventListener("pageshow", onShow);
      clearTimeout(idleTimer); clearTimeout(slowTimer); clearTimeout(stuckTimer); clearTimeout(capTimer);
      release();
    };
  }, []);

  return (
    <>
      <div className="progress" data-active={busy} aria-hidden="true"><span /></div>
      {offline ? (
        <div className="busy-toast off" role="alert">
          <span className="spinner" aria-hidden="true" />
          <b>You are offline</b>
          <span className="msg">Changes cannot be saved until your connection is back.</span>
        </div>
      ) : level > 0 ? (
        <div className={`busy-toast${level === 2 ? " warn" : ""}`} role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <b>{level === 1 ? "Still working…" : "This is taking longer than expected"}</b>
          <span className="msg">{level === 1 ? "Please keep this page open." : "Check your connection. If it keeps spinning, reload the page to see whether your change went through."}</span>
        </div>
      ) : null}
    </>
  );
}
