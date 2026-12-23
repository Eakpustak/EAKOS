"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";

/**
 * "Create" in the top bar: the same actions the command palette offers (createActions in lib/nav.ts), for people who prefer a button.
 * A disclosure over plain links (not role="menu"), so Tab, middle-click and screen readers work as they do for any link.
 */
export function QuickCreate({ actions }: { actions: { label: string; href: string }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const path = usePathname();

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    const onOutside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
    };
  }, [open]);

  return (
    <div ref={box} className="quick-create">
      <button ref={button} type="button" className="icon-btn" aria-label="Create" title="Create" aria-expanded={open} aria-controls="quick-create" onClick={() => setOpen((v) => !v)}>
        <Plus className="ic" aria-hidden="true" />
      </button>
      <ul id="quick-create" className="quick-create-list" hidden={!open}>
        {actions.map((a) => <li key={a.href}><Link href={a.href} onClick={() => setOpen(false)}>{a.label}</Link></li>)}
      </ul>
    </div>
  );
}
