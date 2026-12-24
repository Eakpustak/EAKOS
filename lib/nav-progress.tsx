"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { startsNavigation } from "./nav-progress-logic";

function Bar() {
  const [active, setActive] = useState(false);
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The new page arrived: finish.
  useEffect(() => { setActive(false); clearTimeout(timer.current); }, [pathname, search]);

  useEffect(() => {
    const start = () => {
      setActive(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setActive(false), 15000); // never leave it stuck
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a) return;
      if (startsNavigation({
        href: a.getAttribute("href"), target: a.getAttribute("target"), download: a.hasAttribute("download"),
        button: e.button, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey,
        defaultPrevented: e.defaultPrevented,
      }, window.location.href)) start();
    };
    // Back/forward while a load is in flight can leave the path unchanged, so the effect above never fires.
    const stop = () => { setActive(false); clearTimeout(timer.current); };
    window.addEventListener("popstate", stop);
    document.addEventListener("click", onClick, true);
    return () => { window.removeEventListener("popstate", stop); document.removeEventListener("click", onClick, true); clearTimeout(timer.current); };
  }, []);

  return <div className="nav-progress" data-active={active || undefined} role="progressbar" aria-hidden={!active} aria-label="Loading page" />;
}

export function NavProgress() {
  return <Suspense fallback={null}><Bar /></Suspense>;
}
