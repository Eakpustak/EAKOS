import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { stateMatches } from "@/lib/google-oauth";
import { completeSignIn, hashTicket, loadSignInClient, newTicket, readSignInPending, SIGNIN_COOKIE, TICKET_TTL_MS } from "@/lib/google-signin";
import { appBase } from "@/lib/app-url";

export const dynamic = "force-dynamic";

/** Google sends the browser back here. State, nonce, PKCE and the ID token are all checked before anything is trusted. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cookie = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${SIGNIN_COOKIE}=`))?.slice(SIGNIN_COOKIE.length + 1);
  const pending = readSignInPending(cookie, process.env.NEXTAUTH_SECRET ?? "", Date.now());
  const audit = (action: string, outcome: string, actorUserId: string | null, metadata?: Record<string, string>) =>
    db.auditEvent.create({ data: { actorUserId, action, resourceType: "user", resourceId: actorUserId, outcome, metadata } }).catch(() => undefined);
  const go = (to: string, params: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`${to}?${new URLSearchParams(params)}`, appBase(req.url)));
    res.cookies.set(SIGNIN_COOKIE, "", { path: "/api/google", maxAge: 0 }); // one use only
    return res;
  };
  const link = pending?.mode === "link";
  const fail = (key: string, why: string, uid: string | null = null) => audit(link ? "google.link" : "auth.google", "failed", uid, { reason: why }).then(() => link ? go("/settings", { error: "Google linking did not complete. Try again." }) : go("/login", { gerror: key }));

  const client = loadSignInClient();
  if (!client) return go("/login", { gerror: "config" });
  if (!pending || !stateMatches(url.searchParams.get("state"), pending.state)) return fail("expired", "state");
  if (url.searchParams.get("error")) return fail("failed", "declined");
  const code = url.searchParams.get("code");
  if (!code) return fail("failed", "no code");

  let who: { sub: string; email: string };
  try { who = await completeSignIn(client, fetch as never, code, pending.verifier, pending.nonce, Date.now()); }
  catch (e) { return fail("failed", (e instanceof Error ? e.message : "error").slice(0, 120), pending.userId ?? null); }

  if (pending.mode === "link") {
    const session = await getServerSession(authOptions);
    const sid = (session?.user as { id?: string } | undefined)?.id;
    if (!sid || sid !== pending.userId) return fail("failed", "session mismatch");
    const owner = await db.user.findUnique({ where: { googleSubject: who.sub }, select: { id: true } });
    if (owner && owner.id !== sid) return go("/settings", { error: "That Google account is already linked to another EAK OS person." });
    await db.user.update({ where: { id: sid }, data: { googleSubject: who.sub, googleEmail: who.email, googleLinkedAt: new Date() } });
    await audit("google.link", "success", sid, { email: who.email });
    return go("/settings", { ok: `Google account ${who.email} is linked. You can now use Continue with Google to sign in.` });
  }

  // Login: only a person who already linked this exact Google account (by `sub`). No automatic linking by email, no self-registration.
  const user = await db.user.findUnique({ where: { googleSubject: who.sub }, select: { id: true, status: true } });
  if (!user) { await audit("auth.google", "denied", null, { reason: "unlinked", email: who.email }); return go("/login", { gerror: "unlinked" }); }
  if (user.status !== "ACTIVE") { await audit("auth.google", "denied", user.id, { reason: "inactive" }); return go("/login", { gerror: "inactive" }); }
  const ticket = newTicket();
  await db.googleLoginTicket.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  await db.googleLoginTicket.create({ data: { ticketHash: hashTicket(ticket), userId: user.id, expiresAt: new Date(Date.now() + TICKET_TTL_MS) } });
  return go("/login", { gticket: ticket });
}
