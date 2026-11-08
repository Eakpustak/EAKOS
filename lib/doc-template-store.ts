import { db } from "./db";
import { templateFrom } from "./doc-template";
import type { Template } from "./doc-template";

type Reader = Pick<typeof db, "docTemplate">;

/** The company template, or the built-in defaults when nobody has saved one. Works on `db` or inside a transaction. */
export async function loadTemplate(reader: Reader = db): Promise<Template> {
  const row = await reader.docTemplate.findUnique({ where: { id: "default" } });
  return templateFrom(row, process.env.COMPANY_NAME);
}
