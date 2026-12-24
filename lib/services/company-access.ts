import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ACCESS_KINDS, COMPANY_AREAS, REASON_MAX } from "../company-access";
import { db } from "../db";
import { parseDueDate, todayStr } from "../tasks";
import { ServiceError } from "./errors";

/** Giving and ending access to the company overview (lib/company-access.ts). Administrators only, never for themselves. */

type Admin = { id: string; systemRole: string };
const schema = z.object({
  userId: z.string().min(1, "Choose a person").max(60),
  kind: z.enum(ACCESS_KINDS, { errorMap: () => ({ message: "Choose founder or advisor" }) }),
  areas: z.array(z.enum(COMPANY_AREAS)).max(3),
  endsOn: z.string().max(10),
  reason: z.string().trim().min(3, "Say why this person needs it").max(REASON_MAX, `That is too long (max ${REASON_MAX})`),
});
const onlyAdmin = (a: Admin) => { if (a.systemRole !== "ADMIN") throw new ServiceError("FORBIDDEN", "Only an administrator can do this."); };

export const openAccess = (userId: string) => db.companyAccess.findFirst({ where: { userId, revokedAt: null } });

export async function giveCompanyAccess(admin: Admin, input: z.input<typeof schema>): Promise<void> {
  onlyAdmin(admin);
  const r = schema.safeParse(input);
  if (!r.success) throw new ServiceError("INVALID", r.error.issues[0].message, String(r.error.issues[0].path[0]));
  const d = r.data, areas = d.kind === "FOUNDER" ? [...COMPANY_AREAS] : [...new Set(d.areas)];
  if (d.userId === admin.id) throw new ServiceError("FORBIDDEN", "Another administrator has to give you this.", "userId");
  if (!areas.length) throw new ServiceError("INVALID", "Choose at least one area for an advisor.", "areas");
  const endsOn = d.endsOn ? parseDueDate(d.endsOn) : null;
  if (d.endsOn && !endsOn) throw new ServiceError("INVALID", "The end date is not valid.", "endsOn");
  if (d.kind === "ADVISOR" && !endsOn) throw new ServiceError("INVALID", "An advisor's access needs an end date.", "endsOn");
  if (d.endsOn && d.endsOn < todayStr()) throw new ServiceError("INVALID", "The end date is in the past.", "endsOn");
  if (!(await db.user.findFirst({ where: { id: d.userId, status: "ACTIVE" }, select: { id: true } }))) throw new ServiceError("INVALID", "Choose an active person.", "userId");
  try {
    await db.$transaction(async (tx) => {
      await tx.companyAccess.updateMany({ where: { userId: d.userId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: admin.id } });
      await tx.companyAccess.create({ data: { userId: d.userId, kind: d.kind, areas, reason: d.reason, endsOn, grantedById: admin.id } });
      await tx.notification.create({ data: { userId: d.userId, type: "account.company_access", title: "You can now open the company overview" } });
      await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "user.company_access_give", resourceType: "user", resourceId: d.userId, outcome: "success", metadata: { kind: d.kind, areas, endsOn: d.endsOn || null } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ServiceError("STALE", "Someone else just changed this person's access. Check it and try again.");
    throw e;
  }
}

export async function endCompanyAccess(admin: Admin, id: string): Promise<{ changed: boolean }> {
  onlyAdmin(admin);
  const g = await db.companyAccess.findUnique({ where: { id } });
  if (!g) throw new ServiceError("NOT_FOUND", "That access does not exist.");
  return db.$transaction(async (tx) => {
    const r = await tx.companyAccess.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: admin.id } });
    if (r.count === 0) return { changed: false };
    await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "user.company_access_end", resourceType: "user", resourceId: g.userId, outcome: "success" } });
    return { changed: true };
  });
}
