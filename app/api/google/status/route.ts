import { loadSignInClient } from "@/lib/google-signin";

export const dynamic = "force-dynamic";

/** Public, secret-free: lets the sign-in page decide whether to show "Continue with Google". */
export async function GET() {
  return Response.json({ signIn: loadSignInClient() !== null }, { headers: { "Cache-Control": "no-store" } });
}
