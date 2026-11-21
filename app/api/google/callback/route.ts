import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { exchangeCode, loadOAuthClient, OAUTH_COOKIE, readPending, stateMatches } from "@/lib/google-oauth";
import { seal, secretKey } from "@/lib/secret-box";
import { appBase } from "@/lib/app-url";

export const dynamic = "force-dynamic";

function done(req: Request, kind: "ok" | "error", msg: string) {
  const res = NextResponse.redirect(new URL(`/admin/google?${new URLSearchParams({ [kind]: msg })}`, appBase(req.url)));
  res.cookies.set(OAUTH_COOKIE, "", { path: "/api/google", maxAge: 0 }); // one use only
  return res;
}

/** Google sends the administrator back here with `code` and `state`. Both must match what /connect stored for this same signed-in admin. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  const user = id ? await db.user.findUnique({ where: { id }, select: { id: true, systemRole: true, status: true } }) : null;
  if (!user || user.status !== "ACTIVE" || user.systemRole !== "ADMIN") return NextResponse.redirect(new URL("/", appBase(req.url)));

  const cookie = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${OAUTH_COOKIE}=`))?.slice(OAUTH_COOKIE.length + 1);
  const pending = readPending(cookie, process.env.NEXTAUTH_SECRET ?? "", Date.now());
  const failAudit = (why: string) => db.auditEvent.create({ data: { actorUserId: user.id, action: "google.connect", resourceType: "google", outcome: "failed", metadata: { reason: why } } }).catch(() => undefined);

  if (url.searchParams.get("error")) { await failAudit("declined"); return done(req, "error", "Google sign-in was cancelled or declined."); }
  if (!pending || pending.userId !== user.id || !stateMatches(url.searchParams.get("state"), pending.state)) {
    await failAudit("state"); return done(req, "error", "That sign-in link expired or did not match. Press Connect Google account again.");
  }
  const code = url.searchParams.get("code"), client = loadOAuthClient();
  if (!code || !client) { await failAudit("config"); return done(req, "error", "Google sign-in is not configured. Check GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_URL."); }

  try {
    const t = await exchangeCode(client, fetch as never, code, pending.verifier);
    const enc = seal(t.refreshToken, secretKey());
    await db.googleConnection.upsert({
      where: { id: "default" },
      create: { id: "default", accountEmail: t.email, refreshTokenEnc: enc, scope: t.scope, status: "CONNECTED", connectedById: user.id },
      update: { accountEmail: t.email, refreshTokenEnc: enc, scope: t.scope, status: "CONNECTED", lastError: null, connectedById: user.id, connectedAt: new Date() },
    });
    // Meetings that were waiting because Google was not set up are sent now.
    await db.meeting.updateMany({ where: { syncStatus: { in: ["SKIPPED", "FAILED"] } }, data: { syncStatus: "PENDING", syncAttempts: 0, syncAttemptedAt: null } });
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "google.connect", resourceType: "google", outcome: "success", metadata: { account: t.email } } });
    return done(req, "ok", `Connected ${t.email}. New meetings now get a Google Meet link.`);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : "Google sign-in failed").slice(0, 200);
    await failAudit(msg);
    return done(req, "error", msg);
  }
}
