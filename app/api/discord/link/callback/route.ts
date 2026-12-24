import { mustSetUpTwoStep } from "@/lib/two-step";
import { NextResponse } from "next/server";
import { activeSessionUser } from "@/lib/auth";
import { appBase } from "@/lib/app-url";
import { discordLinkApi, loadDiscordConfig } from "@/lib/discord-api";
import { ServiceError } from "@/lib/services/errors";
import { finishDiscordLink } from "@/lib/services/discord-link";

export const dynamic = "force-dynamic";

/** Discord sends the browser back here. The request must belong to the person who is signed in right now. */
export async function GET(req: Request) {
  const to = (path: string, params?: Record<string, string>) => NextResponse.redirect(new URL(`${path}${params ? `?${new URLSearchParams(params)}` : ""}`, appBase(req.url)));
  const user = await activeSessionUser();
  if (!user) return to("/login");
  if (user.mustChangePassword) return to("/settings", { required: "1" });
  if (mustSetUpTwoStep(user)) return to("/settings", { twostep: "1" });
  const cfg = loadDiscordConfig();
  if (!cfg) return to("/settings", { error: "Discord is not set up on this server." });
  const q = new URL(req.url).searchParams;
  try {
    // Declining on Discord comes back with `error` and no code; the service then closes the request.
    const { name } = await finishDiscordLink(user, { state: (q.get("state") ?? "").slice(0, 200), code: q.get("error") ? "" : (q.get("code") ?? "").slice(0, 500) }, discordLinkApi(cfg));
    return to("/settings", { ok: `Discord account ${name} is linked.` });
  } catch (e) {
    if (!(e instanceof ServiceError)) console.error("discord link failed:", e instanceof Error ? e.name : "error");
    return to("/settings", { error: e instanceof ServiceError ? e.message : "Discord linking did not complete. Please try again." });
  }
}
