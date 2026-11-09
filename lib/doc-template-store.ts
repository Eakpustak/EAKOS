import { db } from "./db";
import { templateFrom } from "./doc-template";
import type { Template } from "./doc-template";
import { getFile, sha256 } from "./document-storage";

type Reader = Pick<typeof db, "docTemplate">;

/** The company template, or the built-in defaults when nobody has saved one. Works on `db` or inside a transaction. */
export async function loadTemplate(reader: Reader = db): Promise<Template> {
  const row = await reader.docTemplate.findUnique({ where: { id: "default" } });
  return templateFrom(row, process.env.COMPANY_NAME);
}

/**
 * The logo's bytes, or null when there is no logo, the file is missing, or it no longer matches the hash on record. A bad logo
 * must never stop an invoice from printing, so every failure here is logged and answered with "no logo".
 */
export async function loadLogoBytes(t: Template): Promise<Uint8Array | null> {
  if (!t.logo) return null;
  try {
    const bytes = await getFile(t.logo.key);
    if (!bytes) { console.error("template logo: file missing on disk"); return null; }
    if (bytes.length !== t.logo.bytes || sha256(bytes) !== t.logo.sha256) { console.error("template logo: file does not match its record"); return null; }
    return new Uint8Array(bytes);
  } catch (e) {
    console.error("template logo: storage read failed", e);
    return null;
  }
}
