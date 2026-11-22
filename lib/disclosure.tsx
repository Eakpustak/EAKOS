import type { ReactNode } from "react";

/**
 * A section inside an "Actions" card that stays collapsed until it is needed.
 * Native <details>: no client JS, keyboard and screen-reader friendly, and the form inside still posts normally.
 * Put several of these inside one `.card` instead of stacking one card per form.
 */
export function Disclosure({ title, hint, defaultOpen, children }: { title: string; hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details className="disclosure" open={defaultOpen || undefined}>
      <summary>
        <span>{title}{hint && <span className="sub-line">{hint}</span>}</span>
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}
