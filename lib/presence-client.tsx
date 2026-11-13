"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * The heartbeat (docs/PRESENCE.md). Renders nothing. Every 30 seconds, and when the tab becomes visible again, it tells the server
 * `active` (tab visible and the person used the mouse, keyboard, touch or scroll in the last 5 minutes) or `away`.
 * It sends that one word. It does not read keys, text, the screen or any other tab. The constants mirror lib/presence.ts.
 * `lastInput` lives at module level so it survives moving between pages (each page mounts its own shell).
 */
const BEAT_MS = 30_000;
const IDLE_MS = 300_000;
let lastInput = typeof Date !== "undefined" ? Date.now() : 0;

export function PresenceBeat() {
  useEffect(() => {
    let lastMove = 0;
    const touch = () => { lastInput = Date.now(); };
    const onMove = () => { const n = Date.now(); if (n - lastMove > 1000) { lastMove = n; lastInput = n; } }; // mousemove fires constantly; once a second is plenty
    const events: [keyof DocumentEventMap, EventListener][] = [["mousemove", onMove], ["pointerdown", touch], ["keydown", touch], ["touchstart", touch], ["wheel", touch], ["scroll", touch]];
    for (const [e, f] of events) document.addEventListener(e, f, { passive: true, capture: true });

    const beat = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const active = document.visibilityState === "visible" && Date.now() - lastInput < IDLE_MS;
      fetch("/api/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: active ? "active" : "away" }), keepalive: true, credentials: "same-origin" }).catch(() => { /* offline or signed out: the next beat tries again */ });
    };
    const onVisible = () => { if (document.visibilityState === "visible") beat(); };
    beat();
    const timer = window.setInterval(beat, BEAT_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      for (const [e, f] of events) document.removeEventListener(e, f, { capture: true });
    };
  }, []);
  return null;
}

/** Re-reads the page's data every minute so the team view stays current without a reload. */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => window.clearInterval(t);
  }, [router, seconds]);
  return null;
}
