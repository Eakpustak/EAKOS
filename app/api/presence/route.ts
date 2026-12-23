import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { isSessionStale } from "@/lib/account";
import { MAX_BODY_BYTES, originAllowed, parseBeat } from "@/lib/presence";
import { recordBeat } from "@/lib/presence-server";

export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Heartbeat from the portal tab (docs/PRESENCE.md). Signed-in people only, and only about themselves: the person is taken from the
 * session, never from the request. The body is `{"state":"active"|"away"}` and nothing else is read.
 */
export async function POST(req: Request) {
  if (!originAllowed(req.headers.get("origin"), req.headers.get("host"))) return json({ error: "forbidden" }, 403);

  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  if (!id) return json({ error: "unauthorized" }, 401);
  // Same checks as requireUser: a deactivated person, or a sign-in ended by a password change or "sign out everywhere", records nothing.
  const user = await db.user.findUnique({ where: { id }, select: { status: true, passwordChangedAt: true, sessionsRevokedAt: true } });
  const authAt = (session as unknown as { authAt?: number } | null)?.authAt;
  if (!user || user.status !== "ACTIVE" || isSessionStale(authAt, user.passwordChangedAt, user.sessionsRevokedAt)) return json({ error: "unauthorized" }, 401);

  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
  const state = parseBeat(body);
  if (!state) return json({ error: "invalid state" }, 400);

  try {
    const r = await recordBeat(id, state);
    return json({ ok: true, recorded: r.recorded }, 200);
  } catch (e) {
    console.error("presence beat failed", e);
    return json({ error: "could not be recorded" }, 500);
  }
}
