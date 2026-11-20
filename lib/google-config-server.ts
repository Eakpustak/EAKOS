import { db } from "./db";
import { loadGoogleConfig, type GoogleConfig } from "./google-calendar";
import { loadOAuthClient } from "./google-oauth";
import { open, secretKey } from "./secret-box";

/**
 * Which Google account do meetings use? In order:
 *  1. the account an administrator connected in the portal (Admin, Google Calendar): client id/secret from the environment, refresh token from the database (decrypted here);
 *  2. the environment settings (GOOGLE_REFRESH_TOKEN, or the Workspace service account), as before.
 * A connection marked ERROR (Google refused the token) is skipped, so the meeting says "not set up" instead of failing every 30 seconds.
 */
export async function loadGoogleConfigAsync(env: Record<string, string | undefined> = process.env): Promise<GoogleConfig | null> {
  const client = loadOAuthClient(env);
  if (client) {
    try {
      const row = await db.googleConnection.findUnique({ where: { id: "default" } });
      if (row && row.status === "CONNECTED") {
        const token = open(row.refreshTokenEnc, secretKey(env));
        if (token) {
          return {
            mode: "oauth", clientId: client.clientId, clientSecret: client.clientSecret, refreshToken: token, account: row.accountEmail,
            calendarId: (env.GOOGLE_CALENDAR_ID ?? "").trim() || "primary", tokenUri: "https://oauth2.googleapis.com/token", apiBase: "https://www.googleapis.com/calendar/v3",
          };
        }
      }
    } catch (e) {
      console.error("[meetings] could not read the connected Google account:", e instanceof Error ? e.message : e);
    }
  }
  return loadGoogleConfig(env);
}

/** Remember that Google refused the saved token, so /admin/google shows "Reconnect" and the worker stops trying. */
export async function markGoogleBroken(message: string): Promise<void> {
  await db.googleConnection.updateMany({ where: { id: "default", status: "CONNECTED" }, data: { status: "ERROR", lastError: message.slice(0, 300) } });
}
