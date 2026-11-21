import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildAuthUrl, loadOAuthClient, newPkce, newState, OAUTH_COOKIE, OAUTH_COOKIE_TTL_SEC, signPending } from "@/lib/google-oauth";
import { appBase } from "@/lib/app-url";

export const dynamic = "force-dynamic";

const back = (req: Request, msg: string) => NextResponse.redirect(new URL(`/admin/google?${new URLSearchParams({ error: msg })}`, appBase(req.url)));

/** Admin presses "Connect Google account": remember a one-time state and PKCE verifier in a signed HttpOnly cookie, then send them to Google. */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  const user = id ? await db.user.findUnique({ where: { id }, select: { id: true, systemRole: true, status: true } }) : null;
  if (!user || user.status !== "ACTIVE" || user.systemRole !== "ADMIN") return NextResponse.redirect(new URL("/", appBase(req.url)));

  const client = loadOAuthClient();
  const secret = process.env.NEXTAUTH_SECRET ?? "";
  if (!client) return back(req, "Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_URL in .env first (see DEPLOY.md), then restart.");
  if (!secret || secret === "change-me") return back(req, "Set a real NEXTAUTH_SECRET in .env first.");

  const { verifier, challenge } = newPkce(), state = newState();
  const res = NextResponse.redirect(buildAuthUrl(client, state, challenge));
  res.cookies.set(OAUTH_COOKIE, signPending({ state, verifier, userId: user.id, exp: Date.now() + OAUTH_COOKIE_TTL_SEC * 1000 }, secret), {
    httpOnly: true, sameSite: "lax", secure: client.redirectUri.startsWith("https://"), path: "/api/google", maxAge: OAUTH_COOKIE_TTL_SEC,
  });
  return res;
}
