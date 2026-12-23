import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { csvFileName } from "@/lib/csv";
import { buildExport, isExportKind } from "@/lib/csv-export";
import { todayStr } from "@/lib/tasks";

export const dynamic = "force-dynamic";

/** CSV download. Each kind applies its list page's access rule (lib/csv-export.ts); a refused kind looks missing. Every export is audited. */
export async function GET(_req: Request, props: { params: Promise<{ kind: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  if (!isExportKind(params.kind)) return new Response("Not found", { status: 404 });
  const out = await buildExport(user, params.kind);
  await db.auditEvent.create({ data: { actorUserId: user.id, action: "export.csv", resourceType: "export", resourceId: params.kind, outcome: out ? "success" : "denied", metadata: out ? { rows: out.rows } : undefined } });
  if (!out) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(out.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFileName(params.kind, todayStr())}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
