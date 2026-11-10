"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { STATUS_URL_KEY, validateStatusUrl } from "@/lib/status-page";

function back(kind: "error" | "ok", msg: string): never {
  redirect(`/status?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

/** Administrator only: set, change or clear the Uptime Kuma status page address. */
export async function saveStatusUrl(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "admin.status.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "status.write", resourceType: "setting", outcome: "denied" } });
    redirect("/status");
  }
  const url = validateStatusUrl(String(formData.get("url") ?? ""));
  if (url === null) back("error", "Enter the full address of the status page, starting with http:// or https://, with no spaces and no user name or password in it.");
  try {
    await db.$transaction(async (tx) => {
      if (url === "") await tx.appSetting.deleteMany({ where: { key: STATUS_URL_KEY } });
      else await tx.appSetting.upsert({ where: { key: STATUS_URL_KEY }, update: { value: url, updatedById: user.id }, create: { key: STATUS_URL_KEY, value: url, updatedById: user.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "status.url", resourceType: "setting", resourceId: STATUS_URL_KEY, outcome: "success", metadata: { cleared: url === "" } } });
    });
  } catch (e) {
    console.error("saveStatusUrl failed", e);
    back("error", "The address could not be saved. Nothing was changed.");
  }
  revalidatePath("/status");
  back("ok", url === "" ? "The status page was removed." : "The status page address was saved.");
}
