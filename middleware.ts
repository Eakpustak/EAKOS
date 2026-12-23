export { default } from "next-auth/middleware";

export const config = {
  matcher: ["/((?!login|enquiry|privacy|password-reset|api/auth|api/google/signin|api/google/status|api/health|api/monitoring/kuma|api/discord/interactions|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png).*)"],
};
