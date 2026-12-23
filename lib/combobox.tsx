"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronsUpDown } from "lucide-react";

export type ComboOption = { value: string; label: string; hint?: string };

/** Case- and accent-insensitive match on the label and the hint. Exported for tests. */
export function filterOptions(options: ComboOption[], q: string): ComboOption[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const t = norm(q.trim());
  if (!t) return options;
  const words = t.split(/\s+/);
  return options.filter((o) => { const hay = norm(`${o.label} ${o.hint ?? ""}`); return words.every((w) => hay.includes(w)); });
}

/**
 * UI/UX Phase 7b (D1): a searchable single-select for long lists of people, clients and vendors.
 * ARIA 1.2 combobox: the text input has role="combobox" and points at a listbox; ↑ ↓ move, Enter picks, Escape closes.
 * The chosen value is posted as a hidden input under `name`, so server actions are unchanged. Typed text that does not
 * match an option is invalid (the browser blocks the submit), and leaving the field puts the chosen label back.
 * `aria-describedby` and `aria-invalid` arrive from <Field> and land on the input, like a native control.
 */
export function Combobox({
  id, name, options, defaultValue = "", required, placeholder = "Type to search", noneLabel,
  "aria-describedby": describedBy, "aria-invalid": invalid,
}: {
  id: string; name: string; options: ComboOption[]; defaultValue?: string; required?: boolean; placeholder?: string;
  /** Offer an empty choice with this label (for optional fields). */
  noneLabel?: string;
  "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false";
}) {
  const all = useMemo(() => (noneLabel ? [{ value: "", label: noneLabel }, ...options] : options), [options, noneLabel]);
  const labelOf = (v: string) => all.find((o) => o.value === v)?.label ?? "";
  const [value, setValue] = useState(defaultValue);
  const [text, setText] = useState(() => (defaultValue || noneLabel ? labelOf(defaultValue) : ""));
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = `${useId()}-list`;

  const shown = useMemo(() => (typed ? filterOptions(all, text) : all), [all, text, typed]);

  // The browser's own validation: typed text must be a real option, and a required field needs one.
  useEffect(() => {
    const el = input.current; if (!el) return;
    const ok = text === labelOf(value) && (!required || value !== "");
    el.setCustomValidity(ok ? "" : text.trim() ? "Pick one of the suggestions." : "Please choose one.");
  });

  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open]);

  const pick = (o: ComboOption) => { setValue(o.value); setText(o.label); setTyped(false); setOpen(false); };
  const restore = () => { setText(labelOf(value)); setTyped(false); setOpen(false); };
  const openAt = () => { setActive(Math.max(0, shown.findIndex((o) => o.value === value))); setOpen(true); };

  return (
    <div className="combo">
      <input type="hidden" name={name} value={value} />
      <input
        ref={input} id={id} data-field={name} type="text" role="combobox" autoComplete="off" spellCheck={false}
        aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        aria-describedby={describedBy} aria-invalid={invalid}
        required={required} placeholder={placeholder} value={text}
        onChange={(e) => { setText(e.target.value); setTyped(true); setActive(0); setOpen(true); if (!e.target.value && !required) setValue(""); }}
        onFocus={(e) => e.target.select()}
        onClick={() => (open ? setOpen(false) : openAt())}
        onBlur={restore}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); if (!open) openAt(); else setActive((a) => Math.min(shown.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); if (!open) openAt(); else setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === "Home" && open) { e.preventDefault(); setActive(0); }
          else if (e.key === "End" && open) { e.preventDefault(); setActive(shown.length - 1); }
          else if (e.key === "Enter" && open) { e.preventDefault(); if (shown[active]) pick(shown[active]); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); restore(); }
        }}
      />
      <ChevronsUpDown className="ic combo-ic" aria-hidden="true" />
      {open && (
        <ul ref={list} id={listId} role="listbox" className="combo-list" aria-label="Suggestions">
          {shown.length === 0 && <li className="combo-empty" role="presentation">No match for “{text.trim()}”.</li>}
          {shown.map((o, i) => (
            <li key={o.value || "__none"} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === value}
              className={`combo-opt${i === active ? " active" : ""}`}
              // mousedown, not click: picking must happen before the input's blur restores the old label.
              onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseMove={() => setActive(i)}>
              <span className="combo-label">{o.label}</span>{o.hint && <span className="combo-hint">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
