export { default } from "next-auth/middleware";

export const config = {
  matcher: ["/((?!login|enquiry|api/auth|api/health|api/monitoring/kuma|_next/static|_next/image|favicon.ico).*)"],
};
