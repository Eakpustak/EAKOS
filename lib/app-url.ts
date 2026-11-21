/**
 * The public address of the app, for building redirects. Behind a reverse proxy (Caddy in front of the container),
 * `req.url` holds the container's internal address (for example http://0.0.0.0:3000), which a browser cannot open.
 * APP_URL (or NEXTAUTH_URL) is the address people actually use, so redirects are built on that. Falls back to the
 * request's own address when neither is set, which is what you want in local development.
 */
export function appBase(requestUrl: string, env: Record<string, string | undefined> = process.env): string {
  const configured = (env.APP_URL || env.NEXTAUTH_URL || "").trim().replace(/\/+$/, "");
  return configured || new URL(requestUrl).origin;
}
