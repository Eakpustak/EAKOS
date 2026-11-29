"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Plus, Search } from "lucide-react";

import { rankPalette, type PaletteItem } from "./palette";
export type { PaletteItem };

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * ⌘K / Ctrl+K (or "/" when not typing): jump to any page in the sidebar, start a common action, or search everything.
 * A native <dialog> (focus trap, Escape and the backdrop come with it). The input is an ARIA combobox over a listbox:
 * arrow keys move the highlight, Enter opens it.
 */
export function CommandPalette({ items }: { items: PaletteItem[] }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const id = useId();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [mac, setMac] = useState(false);

  const results = useMemo(() => {
    const found = rankPalette(items, q);
    return q.trim() ? [...found, { label: `Search everything for “${q.trim()}”`, href: `/search?q=${encodeURIComponent(q.trim())}`, group: "Search" }] : found;
  }, [items, q]);

  const open = useCallback(() => {
    if (dlg.current?.open) return;
    setQ(""); setActive(0);
    dlg.current?.showModal();
    requestAnimationFrame(() => input.current?.focus());
  }, []);
  const go = (it: PaletteItem | undefined) => {
    if (!it) return;
    dlg.current?.close();
    router.push(it.href);
  };

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (dlg.current?.open) dlg.current.close(); else open(); }
      else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target) && !dlg.current?.open) { e.preventDefault(); open(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { document.getElementById(`${id}-o${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, id]);

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); go(results[active]); }
  };

  return (
    <>
      <button type="button" className="palette-trigger" onClick={open} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K /">
        <Search className="ic" aria-hidden="true" />
        <span className="palette-trigger-text">Search or jump to…</span>
        <kbd aria-hidden="true">{mac ? "⌘" : "Ctrl"} K</kbd>
      </button>
      <dialog ref={dlg} className="palette" aria-label="Command palette" onClick={(e) => { if (e.target === dlg.current) dlg.current?.close(); }}>
        <div className="palette-input">
          <Search className="ic" aria-hidden="true" />
          <input
            ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onInputKey}
            role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={results[active] ? `${id}-o${active}` : undefined}
            aria-label="Search pages and actions" placeholder="Search pages and actions…" autoComplete="off" spellCheck={false}
          />
          <kbd aria-hidden="true">Esc</kbd>
        </div>
        <ul id={`${id}-list`} role="listbox" aria-label="Results" className="palette-list">
          {results.length === 0 && <li className="palette-empty" role="presentation">Nothing matches.</li>}
          {results.map((it, i) => (
            <li
              key={`${it.href}-${it.label}`} id={`${id}-o${i}`} role="option" aria-selected={i === active}
              className="palette-opt" onMouseMove={() => setActive(i)} onClick={() => go(it)}
            >
              {it.kind === "action" ? <Plus className="ic" aria-hidden="true" /> : <CornerDownLeft className="ic dim" aria-hidden="true" />}
              <span className="palette-label">{it.label}</span>
              <span className="palette-group">{it.group}</span>
            </li>
          ))}
        </ul>
        <p className="palette-foot" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close</p>
      </dialog>
    </>
  );
}
