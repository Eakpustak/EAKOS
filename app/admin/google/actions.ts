"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadOAuthClient, revokeToken } from "@/lib/google-oauth";
import { open, secretKey } from "@/lib/secret-box";

function back(kind: "error" | "ok", msg: string): never {
  redirect(`/admin/google?${new URLSearchParams({ [kind]: msg })}`);
}

/** Forget the connected account. Meetings stay in the portal; new ones wait ("not set up") until someone connects again. */
export async function disconnectGoogle() {
  const admin = await requireAdmin();
  const row = await db.googleConnection.findUnique({ where: { id: "default" } });
  if (!row) back("error", "No Google account is connected.");
  let revoked = false;
  if (loadOAuthClient()) {
    try { const t = open(row.refreshTokenEnc, secretKey()); if (t) revoked = await revokeToken(fetch as never, t); } catch { /* key missing: just delete */ }
  }
  await db.googleConnection.delete({ where: { id: "default" } });
  await db.auditEvent.create({ data: { actorUserId: admin.id, action: "google.disconnect", resourceType: "google", outcome: "success", metadata: { account: row.accountEmail, revoked } } });
  revalidatePath("/admin/google");
  back("ok", `Disconnected ${row.accountEmail}.${revoked ? " Google was told to forget the token." : ""}`);
}

/** After fixing a problem: put meetings that failed or were skipped back in the queue. */
export async function resendFailedMeetings() {
  const admin = await requireAdmin();
  const r = await db.meeting.updateMany({ where: { syncStatus: { in: ["SKIPPED", "FAILED"] } }, data: { syncStatus: "PENDING", syncAttempts: 0, syncAttemptedAt: null } });
  await db.auditEvent.create({ data: { actorUserId: admin.id, action: "google.resend", resourceType: "google", outcome: "success", metadata: { count: r.count } } });
  revalidatePath("/admin/google");
  back("ok", r.count ? `${r.count} meeting(s) will be sent to Google within a minute.` : "Nothing was waiting.");
}
