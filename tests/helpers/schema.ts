/** Minimal reader for prisma/schema.prisma, shared by the schema tests. Not a Prisma replacement. */
export type Field = { model: string; name: string; type: string; list: boolean; relName: string | null; fields: string[] | null; references: string[] | null };

export function parseSchema(src: string) {
  const text = src.replace(/\/\/.*$/gm, "");
  const modelRe = /^model (\w+) \{([\s\S]*?)^\}/gm;
  const bodies = new Map<string, string>();
  for (let m = modelRe.exec(text); m; m = modelRe.exec(text)) bodies.set(m[1], m[2]);
  const enums = new Set([...text.matchAll(/^enum (\w+) \{/gm)].map((m) => m[1]));
  const fields: Field[] = [];
  for (const [model, body] of bodies) {
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("@@")) continue;
      const m = /^(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/.exec(line);
      if (!m) continue;
      const rest = m[5];
      const rel = /@relation\(([^)]*)\)/.exec(rest)?.[1] ?? null;
      const named = rel ? (/^\s*(?:name:\s*)?"([^"]+)"/.exec(rel)?.[1] ?? null) : null;
      const list = (re: RegExp) => { const x = re.exec(rel ?? ""); return x ? x[1].split(",").map((s) => s.trim()) : null; };
      fields.push({ model, name: m[1], type: m[2], list: !!m[3], relName: named, fields: list(/fields:\s*\[([^\]]*)\]/), references: list(/references:\s*\[([^\]]*)\]/) });
    }
  }
  return { models: new Set(bodies.keys()), enums, fields };
}

