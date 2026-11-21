import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { buildSignInUrl, loadSignInClient, newNonce, newPkce, newState, SIGNIN_COOKIE, SIGNIN_TTL_SEC, signSignInPending, type SignInMode } from "@/lib/google-signin";
import { appBase } from "@/lib/app-url";

export const dynamic = "force-dynamic";

/**
 * Starts Google sign-in (`?mode=login`, public) or account linking (`?mode=link`, signed-in people only).
 * Stores state, nonce and the PKCE verifier in a signed, HttpOnly, 10-minute cookie.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode: SignInMode = url.searchParams.get("mode") === "link" ? "link" : "login";
  const client = loadSignInClient(), secret = process.env.NEXTAUTH_SECRET ?? "";
  const fail = (key: string, to = "/login") => NextResponse.redirect(new URL(`${to}?${new URLSearchParams(to === "/login" ? { gerror: key } : { error: key })}`, appBase(req.url)));
  if (mode === "link") {
    const session = await getServerSession(authOptions);
    const id = (session?.user as { id?: string } | undefined)?.id;
    if (!id) return NextResponse.redirect(new URL("/login", appBase(req.url)));
    if (!client || !secret || secret === "change-me") return fail("Google sign-in is not set up on this server.", "/settings");
    return start(req, client, secret, mode, id);
  }
  if (!client || !secret || secret === "change-me") return fail("config");
  return start(req, client, secret, mode);
}

function start(req: Request, client: NonNullable<ReturnType<typeof loadSignInClient>>, secret: string, mode: SignInMode, userId?: string) {
  const { verifier, challenge } = newPkce(), state = newState(), nonce = newNonce();
  const res = NextResponse.redirect(buildSignInUrl(client, state, nonce, challenge));
  res.cookies.set(SIGNIN_COOKIE, signSignInPending({ state, nonce, verifier, mode, userId, exp: Date.now() + SIGNIN_TTL_SEC * 1000 }, secret), {
    httpOnly: true, sameSite: "lax", secure: client.redirectUri.startsWith("https://"), path: "/api/google", maxAge: SIGNIN_TTL_SEC,
  });
  return res;
}
