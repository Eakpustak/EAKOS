import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { launchDecision } from "@/lib/launcher";

export const dynamic = "force-dynamic";

/**
 * Open an application. The server decides every time: the person must be entitled by the application's rules and it must be
 * switched on. The attempt is recorded either way, then the browser is sent to the application, whose own sign-in applies.
 * A plain link (not a prefetched Next link) points here, so only a real click is recorded.
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const user = await requireUser();
  const app = await db.launcherApp.findUnique({
    where: { id: params.id },
    select: { id: true, name: true, url: true, status: true, everyone: true, grants: { select: { kind: true, departmentId: true, userId: true } } },
  });
  const d = launchDecision({ id: user.id, memberships: user.memberships }, app);
  if (app && d.ok) {
    await db.launcherEvent.create({ data: { appId: app.id, appName: app.name, userId: user.id, outcome: "OPENED" } });
  } else if (app && !d.ok) {
    await db.launcherEvent.create({ data: { appId: app.id, appName: app.name, userId: user.id, outcome: "DENIED", reason: d.reason === "not_found" ? "no_access" : d.reason } });
  }
  // A relative Location keeps working behind the reverse proxy, where the request's own host is the container's.
  const location = d.ok ? d.url : `/apps?${new URLSearchParams({ error: d.message }).toString()}`;
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
