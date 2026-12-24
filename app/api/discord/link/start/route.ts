import { mustSetUpTwoStep } from "@/lib/two-step";
import { NextResponse } from "next/server";
import { activeSessionUser } from "@/lib/auth";
import { appBase } from "@/lib/app-url";
import { loadDiscordConfig } from "@/lib/discord-api";
import { ServiceError } from "@/lib/services/errors";
import { startDiscordLink } from "@/lib/services/discord-link";

export const dynamic = "force-dynamic";

/** "Link Discord" in Account settings: sends the signed-in person to Discord's own consent page. */
export async function GET(req: Request) {
  const to = (path: string, params?: Record<string, string>) => NextResponse.redirect(new URL(`${path}${params ? `?${new URLSearchParams(params)}` : ""}`, appBase(req.url)));
  const user = await activeSessionUser();
  if (!user) return to("/login");
  if (user.mustChangePassword) return to("/settings", { required: "1" });
  if (mustSetUpTwoStep(user)) return to("/settings", { twostep: "1" });
  const cfg = loadDiscordConfig();
  if (!cfg) return to("/settings", { error: "Discord is not set up on this server." });
  try {
    return NextResponse.redirect(await startDiscordLink(user, cfg));
  } catch (e) {
    if (!(e instanceof ServiceError)) console.error("discord link start failed:", e instanceof Error ? e.name : "error");
    return to("/settings", { error: e instanceof ServiceError ? e.message : "Discord linking could not start. Please try again." });
  }
}
