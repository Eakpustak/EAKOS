import { Prisma } from "@prisma/client";
import { db } from "./db";
import { phoneDigits } from "./lead-search";
import { SALES_SLUG } from "./lead-stages";
import { PAUSED_KEY, POINTER_KEY, fixedKey, parsePaused } from "./enquiry-assign";
import {
  ATTEMPT_RETENTION_MS, ENQUIRY_NOTICE_TITLE, ENQUIRY_SOURCE, LEAD_CREATED_TEXT, SYSTEM_USER_EMAIL, SYSTEM_USER_NAME, organisationFor, processEnquiry,
  type EnquiryResult, type EnquiryStore, type ProcessInput,
} from "./enquiry";

/**
 * V3 slice 5.1: the database side of the public enquiry form. All decisions are in `enquiry.ts` (`processEnquiry`); this file only
 * implements its store on Prisma and runs it in ONE transaction, behind a per-address advisory lock so that 50 requests arriving at once
 * are counted one after another instead of all reading the same count.
 */

type Tx = Prisma.TransactionClient;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** NEXTAUTH_SECRET is already required to run the app (docker-compose.yml). The form and the hashes are keyed with it. */
export function enquirySecret(): string {
  const s = process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is not set");
  return s;
}

let systemUserId: string | null = null;
/** The inactive account that owns the creation of website leads. Created on first use; never given a password. Done OUTSIDE the transaction so a race cannot abort it. */
async function ensureSystemUser(): Promise<string> {
  if (systemUserId) return systemUserId;
  const find = () => db.user.findUnique({ where: { email: SYSTEM_USER_EMAIL }, select: { id: true } });
  let u = await find();
  if (!u) {
    try {
      u = await db.user.create({
        data: { email: SYSTEM_USER_EMAIL, displayName: SYSTEM_USER_NAME, status: "DEACTIVATED", passwordHash: null, mustChangePassword: false, emailNotifications: false, systemRole: "MEMBER" },
        select: { id: true },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      u = await find();
    }
  }
  if (!u) throw new Error("website enquiry account could not be created");
  systemUserId = u.id;
  return u.id;
}

function makeStore(tx: Tx, systemId: string): EnquiryStore {
  return {
    async lock(ipHash) {
      // $executeRaw, not $queryRaw: the function returns void, which Prisma cannot read back as a column. Held until the transaction ends. Same address, same lock; other addresses are not slowed down.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`enquiry:${ipHash}`}))`;
    },
    async counts({ ipHash, emailHash }, now) {
      const hour = new Date(now.getTime() - HOUR);
      const day = new Date(now.getTime() - DAY);
      const [ipHour, ipDay, emailDay, globalHour] = await Promise.all([
        tx.enquiryAttempt.count({ where: { ipHash, createdAt: { gte: hour } } }),
        tx.enquiryAttempt.count({ where: { ipHash, createdAt: { gte: day } } }),
        emailHash ? tx.enquiryAttempt.count({ where: { emailHash, outcome: "accepted", createdAt: { gte: day } } }) : Promise.resolve(0),
        tx.enquiryAttempt.count({ where: { outcome: "accepted", createdAt: { gte: hour } } }),
      ]);
      return { ipHour, ipDay, emailDay, globalHour };
    },
    async record(outcome, keys, now) {
      await tx.enquiryAttempt.create({ data: { ipHash: keys.ipHash, emailHash: keys.emailHash, outcome, createdAt: now } });
    },
    async assignmentInput(source) {
      // One lock for every enquiry's owner choice, held to the end of the transaction (after the per-address lock, always in that order).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('enquiry:assign'))`;
      const [rows, settings] = await Promise.all([
        tx.departmentMembership.findMany({ where: { department: { slug: SALES_SLUG }, user: { status: "ACTIVE" } }, select: { userId: true, type: true } }),
        tx.appSetting.findMany({ where: { key: { in: [PAUSED_KEY, POINTER_KEY, fixedKey(source)] } }, select: { key: true, value: true } }),
      ]);
      const val = (k: string) => settings.find((x) => x.key === k)?.value ?? null;
      return {
        memberIds: rows.map((r) => r.userId), headIds: rows.filter((r) => r.type === "HEAD").map((r) => r.userId),
        pausedIds: parsePaused(val(PAUSED_KEY)), fixedOwnerId: val(fixedKey(source)) || null, pointer: val(POINTER_KEY) || null,
      };
    },
    async accept(a, now) {
      // Same form posted twice (double click, back button, retry after a timeout): the first post already made the lead.
      if (await tx.lead.findUnique({ where: { clientToken: a.clientToken }, select: { id: true } })) return "duplicate";
      const e = a.enquiry;
      const lead = await tx.lead.create({
        data: {
          organizationName: organisationFor(e), contactName: e.name, contactEmail: e.email,
          contactPhone: e.phone || null, contactPhoneDigits: e.phone ? phoneDigits(e.phone) || null : null,
          source: ENQUIRY_SOURCE, ownerId: a.assignment.ownerId, createdById: systemId, clientToken: a.clientToken,
        },
      });
      await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: systemId, type: "OWNER", summary: LEAD_CREATED_TEXT } });
      await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: systemId, type: "NOTE", summary: e.message } });
      // Generic title on purpose (RULES 3): no name, organisation or message text in a notification preview or email.
      await tx.notification.create({ data: { userId: a.assignment.ownerId, type: "lead.enquiry", title: ENQUIRY_NOTICE_TITLE, leadId: lead.id } });
      await tx.auditEvent.create({ data: { actorUserId: systemId, action: "enquiry.submit", resourceType: "lead", resourceId: lead.id, outcome: "success", metadata: { ownerId: a.assignment.ownerId, assignedBy: a.assignment.reason } } });
      if (a.assignment.nextPointer) await tx.appSetting.upsert({ where: { key: POINTER_KEY }, update: { value: a.assignment.nextPointer }, create: { key: POINTER_KEY, value: a.assignment.nextPointer } });
      await tx.enquiryAttempt.create({ data: { ipHash: a.ipHash, emailHash: a.emailHash, outcome: "accepted", createdAt: now } });
      return "created";
    },
  };
}

/** Runs one submission. Throws only when the database or the secret is unavailable; the action turns that into a safe message. */
export async function submitEnquiry(input: Omit<ProcessInput, "secret" | "now"> & { now?: Date }): Promise<EnquiryResult> {
  const secret = enquirySecret();
  const now = input.now ?? new Date();
  const systemId = await ensureSystemUser();
  const result = await db.$transaction((tx) => processEnquiry(makeStore(tx, systemId), { ...input, secret, now }), { timeout: 10_000 });

  if (result.kind === "unavailable") {
    // Nobody to own it: say so once in the audit log (no personal data) so an administrator can see why enquiries are being refused.
    await db.auditEvent.create({ data: { actorUserId: systemId, action: "enquiry.submit", resourceType: "lead", outcome: "failed", metadata: { reason: "no active Sales member or head" } } }).catch(() => undefined);
  }
  // Housekeeping: now and then drop attempts older than a week. Best effort; a failure here never affects the visitor.
  if (Math.random() < 0.02) await db.enquiryAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - ATTEMPT_RETENTION_MS) } } }).catch(() => undefined);
  return result;
}
