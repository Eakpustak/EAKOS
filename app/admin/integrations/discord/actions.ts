"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { retryDelivery } from "@/lib/delivery-server";
import { discordAdminApi, DiscordError, loadDiscordConfig } from "@/lib/discord-api";
import { COMMANDS } from "@/lib/discord-commands";
import { loadInteractionConfig } from "@/lib/discord-interactions";
import { unlinkDiscordFor } from "@/lib/services/discord-link";

const PATH = "/admin/integrations/discord";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(kind: "error" | "ok", msg: string): never {
  redirect(`${PATH}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

/** Only messages written for people are shown; anything else is logged by name. */
function explain(what: string, e: unknown): string {
  if (e instanceof DiscordError) return e.message;
  console.error(`${what} failed`, e instanceof Error ? e.name : "error");
  return "That did not work. Please try again.";
}

const audit = (actorUserId: string, action: string, outcome: string) => db.auditEvent.create({ data: { actorUserId, action, resourceType: "discord", outcome } });

export async function checkDiscord() {
  await requireAdmin();
  const cfg = loadDiscordConfig();
  if (!cfg) back("error", "Discord is not set up yet. Fill in the settings first.");
  let found: { bot: string; server: string } | null = null, problem = "";
  try { found = await discordAdminApi(cfg).check(); } catch (e) { problem = explain("checkDiscord", e); }
  if (!found) back("error", problem);
  back("ok", `Connected: the bot ${found.bot} is in ${found.server}.`);
}

export async function registerDiscordCommands() {
  const admin = await requireAdmin();
  const cfg = loadInteractionConfig();
  if (!cfg) back("error", "Commands need DISCORD_PUBLIC_KEY as well. Fill it in and restart first.");
  let count = -1, problem = "";
  try { count = await discordAdminApi(cfg).registerCommands(COMMANDS); } catch (e) { problem = explain("registerDiscordCommands", e); }
  await audit(admin.id, "discord.commands_registered", count >= 0 ? "success" : "failed");
  if (count < 0) back("error", problem);
  back("ok", `${count} commands are now available in the company server.`);
}

export async function retryDiscordDelivery(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const again = await db.$transaction(async (tx) => {
    const ok = await retryDelivery(tx, id);
    if (ok) await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "discord.delivery_retry", resourceType: "discord", resourceId: id, outcome: "success" } });
    return ok;
  });
  revalidatePath(PATH);
  back("ok", again ? "It will be sent again within a minute." : "That message is no longer waiting for a retry.");
}

export async function unlinkPerson(formData: FormData) {
  const admin = await requireAdmin();
  const { changed } = await unlinkDiscordFor(admin, String(formData.get("userId") ?? ""));
  revalidatePath(PATH);
  back("ok", changed ? "Unlinked. They have been told and can link again." : "That person has no linked account.");
}
