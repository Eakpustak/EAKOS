/** Pure helpers for the command palette (lib/command-palette.tsx), kept apart so they can be unit-tested. */
export type PaletteItem = { label: string; href: string; group: string; kind?: "action" };

/** Ranks items for a query: label starting with it first, then a word in the label, then anywhere (label or group). */
export function rankPalette(items: PaletteItem[], query: string, max = 12): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, max);
  const scored: { item: PaletteItem; score: number; i: number }[] = [];
  items.forEach((item, i) => {
    const l = item.label.toLowerCase();
    const score = l.startsWith(q) ? 0 : l.split(/[\s&/-]+/).some((w) => w.startsWith(q)) ? 1 : l.includes(q) ? 2 : item.group.toLowerCase().includes(q) ? 3 : -1;
    if (score >= 0) scored.push({ item, score, i });
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).slice(0, max).map((s) => s.item);
}

