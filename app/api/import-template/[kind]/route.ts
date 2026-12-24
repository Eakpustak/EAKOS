import { requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { COLUMNS, isImportKind } from "@/lib/csv-import";

export const dynamic = "force-dynamic";

/** An empty template with one example row. Holds no data, so any signed-in person may download it. */
export async function GET(_req: Request, props: { params: Promise<{ kind: string }> }) {
  const params = await props.params;
  await requireUser();
  if (!isImportKind(params.kind)) return new Response("Not found", { status: 404 });
  const c = COLUMNS[params.kind];
  return new Response(toCsv([...c.required, ...c.optional], [c.example]), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${params.kind}-template.csv"`, "Cache-Control": "no-store" },
  });
}
