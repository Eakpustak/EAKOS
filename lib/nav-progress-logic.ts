/** Pure decision helpers for the navigation progress bar (kept free of React so they can be unit tested). */

export type ClickInfo = {
  href: string | null;          // the anchor's raw href attribute
  target?: string | null;
  download?: boolean;
  button: number;
  metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean;
  defaultPrevented: boolean;
};

/** True when a click will start an in-app navigation that takes time (so the bar should show). */
export function startsNavigation(c: ClickInfo, currentHref: string): boolean {
  if (c.defaultPrevented || c.button !== 0) return false;
  if (c.metaKey || c.ctrlKey || c.shiftKey || c.altKey) return false;
  if (c.download) return false;
  if (c.target && c.target !== "_self") return false;
  if (!c.href) return false;
  let to: URL, from: URL;
  try { from = new URL(currentHref); to = new URL(c.href, from); } catch { return false; }
  if (to.origin !== from.origin) return false;
  if (to.protocol !== "http:" && to.protocol !== "https:") return false;
  // Same page, only the #hash differs: the browser scrolls, nothing loads.
  if (to.pathname === from.pathname && to.search === from.search) return false;
  return true;
}

/** Remove the one-shot flash parameter(s) from a URL, keeping everything else (including form values). */
export function withoutParams(href: string, names: string[]): string {
  const u = new URL(href);
  for (const n of names) u.searchParams.delete(n);
  return u.pathname + (u.search || "") + u.hash;
}
