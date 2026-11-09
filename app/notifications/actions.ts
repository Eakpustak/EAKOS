"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

/** Mark ONE of the signed-in person's own notifications read or unread. The userId in the filter is what stops anyone touching another person's row. */
export async function setNotificationRead(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "").slice(0, 64);
  const read = formData.get("read") === "1";
  const back = String(formData.get("back") ?? "");
  if (id) await db.notification.updateMany({ where: { id, userId: user.id }, data: { readAt: read ? new Date() : null } });
  revalidatePath("/notifications");
  // Only come back to our own page; anything else (an absolute or foreign address) goes to the default.
  redirect(/^\/notifications(\?[A-Za-z0-9=&_%.-]*)?$/.test(back) ? back : "/notifications");
}
