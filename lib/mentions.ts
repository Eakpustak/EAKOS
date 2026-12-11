/**
 * @mentions in task comments. Pure.
 *
 * A person is mentioned by the part of their work email before the @: "@asha" for asha@company.com. Only colleagues who can
 * open the task are notified; anyone else is ignored (the comment still posts), so a mention can never leak a task.
 */
export const MAX_MENTIONS = 10;
const RE = /(^|[^\w@.])@([a-z0-9][a-z0-9._-]{0,63})/gi;

/** Distinct handles, lower case, in order of first appearance; trailing dots dropped ("@asha." → "asha"). */
export function extractHandles(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(RE)) {
    const h = m[2].toLowerCase().replace(/[._-]+$/, "");
    if (h && !out.includes(h)) out.push(h);
    if (out.length >= MAX_MENTIONS) break;
  }
  return out;
}

export const handleOf = (email: string) => email.split("@")[0].toLowerCase();

/** Match handles to people. A handle shared by two people (same name, different domains) matches nobody. */
export function resolveHandles(handles: string[], people: { id: string; email: string }[]): Map<string, string> {
  const byHandle = new Map<string, string[]>();
  for (const p of people) {
    const h = handleOf(p.email);
    byHandle.set(h, [...(byHandle.get(h) ?? []), p.id]);
  }
  const out = new Map<string, string>();
  for (const h of handles) { const ids = byHandle.get(h); if (ids?.length === 1) out.set(h, ids[0]); }
  return out;
}

/** Splits a comment into text and @handle parts for display. */
export function splitMentions(body: string): { text: string; mention: boolean }[] {
  const parts: { text: string; mention: boolean }[] = [];
  let last = 0;
  for (const m of body.matchAll(RE)) {
    const start = (m.index ?? 0) + m[1].length;
    if (start > last) parts.push({ text: body.slice(last, start), mention: false });
    parts.push({ text: `@${m[2]}`, mention: true });
    last = start + 1 + m[2].length;
  }
  if (last < body.length) parts.push({ text: body.slice(last), mention: false });
  return parts;
}
