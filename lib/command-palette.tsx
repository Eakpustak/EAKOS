"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Search } from "lucide-react";

export type PaletteLink = { href: string; label: string; group: string };

/** Jump to any page: Ctrl/⌘ K, or "/" when not typing in a field. Only lists pages this person can already open. */
export function CommandPalette({ links }: { links: PaletteLink[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return links;
    return links.filter((l) => `${l.label} ${l.group}`.toLowerCase().includes(t));
  }, [q, links]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) { e.preventDefault(); show(); }
      else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); show(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => setI(0), [q]);

  function show() { opener.current = document.activeElement as HTMLElement | null; setQ(""); setOpen(true); }
  function close() { setOpen(false); opener.current?.focus(); }
  function go(l: PaletteLink) { setOpen(false); router.push(l.href); }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setI((v) => Math.min(v + 1, Math.max(results.length - 1, 0))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI((v) => Math.max(v - 1, 0)); }
    else if (e.key === "Enter" && results[i]) { e.preventDefault(); go(results[i]); }
  }

  return (
    <>
      <button type="button" className="search-btn" onClick={show} aria-label="Search pages" aria-keyshortcuts="Control+K Meta+K">
        <Search className="ic" aria-hidden="true" /><span>Go to…</span><kbd>Ctrl K</kbd>
      </button>
      {open && (
        <div className="palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Go to a page" onKeyDown={onKeyDown}>
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Go to a page…" aria-label="Page name" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={results[i] ? `pal-${i}` : undefined} autoComplete="off" />
            {results.length === 0 ? <div className="none">No page matches “{q}”.</div> : (
              <ul id="palette-list" role="listbox">
                {results.map((l, n) => (
                  <li key={l.href} id={`pal-${n}`} role="option" aria-selected={n === i} onMouseMove={() => setI(n)}>
                    <a href={l.href} onClick={(e) => { e.preventDefault(); go(l); }}>{l.label}<small>{l.group}</small></a>
                  </li>
                ))}
              </ul>
            )}
            <div className="palette-foot"><span>↑ ↓ to move</span><span><CornerDownLeft className="ic" aria-hidden="true" style={{ width: ".8rem", height: ".8rem", verticalAlign: "-2px" }} /> to open</span><span>Esc to close</span></div>
          </div>
        </div>
      )}
    </>
  );
}
