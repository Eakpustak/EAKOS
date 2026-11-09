export { default } from "next-auth/middleware";

export const config = {
  matcher: ["/((?!login|api/auth|api/health|api/monitoring/kuma|api/github/webhook|_next/static|_next/image|favicon.ico).*)"],
};
