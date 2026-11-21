export { default } from "next-auth/middleware";

export const config = {
  matcher: ["/((?!login|enquiry|privacy|api/auth|api/google/signin|api/google/status|api/health|api/monitoring/kuma|_next/static|_next/image|favicon.ico).*)"],
};
