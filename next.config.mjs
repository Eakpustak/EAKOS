/** @type {import('next').NextConfig} */
// bodySizeLimit: the document register accepts files up to 5 MB, and server actions default to 1 MB.
// instrumentationHook: lets instrumentation.ts start the notification email worker (Next 14.2 needs the flag).

// Security headers from the app itself, so they do not depend on the proxy in front of it (EAKOS-PLAN S1, S2).
// The content policy is REPORT-ONLY: browsers log what it would block and block nothing. Enforce it only after a browser run of the
// real app shows no violations. 'unsafe-inline' for scripts is interim (Next's inline hydration scripts need a nonce first).
// 'unsafe-eval' is only for `next dev`, which runs its modules through eval.
// frame-src https: is for the Uptime Kuma page on /status, whose address is a setting.
const contentPolicy = [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'",
  "connect-src 'self'", "frame-src https:", "form-action 'self' https://accounts.google.com",
].join("; ");
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Content-Security-Policy-Report-Only", value: contentPolicy },
];

export default { headers: async () => [{ source: "/:path*", headers: securityHeaders }], poweredByHeader: false, reactStrictMode: true, experimental: { instrumentationHook: true, serverActions: { bodySizeLimit: "6mb" } } };
