import { randomUUID } from "node:crypto";

/**
 * Helpers for tests that run against a REAL PostgreSQL (`npm run test:db`, in CI). Import this file before anything that imports
 * lib/db: it points Prisma at TEST_DATABASE_URL. It refuses any database whose name does not contain "test", so these tests can
 * never write to a development or production database. Tests create their own rows with random ids and delete nothing.
 */
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set. These tests need an empty PostgreSQL database with the migrations applied.");
if (!new URL(url).pathname.slice(1).includes("test")) throw new Error("TEST_DATABASE_URL must name a database containing \"test\".");
process.env.DATABASE_URL = url;

const uid = () => randomUUID().slice(0, 8);

export async function makeDepartment(name = "Dept") {
  const { db } = await import("../../lib/db");
  const k = uid();
  return db.department.create({ data: { name: `${name} ${k}`, slug: `${name.toLowerCase()}-${k}` } });
}

/** A person in the shape requireUser() returns, as far as the visibility filters use it. */
export async function makePerson(o: { departmentId?: string; head?: boolean; admin?: boolean; status?: "ACTIVE" | "DEACTIVATED" } = {}) {
  const { db } = await import("../../lib/db");
  const k = uid();
  return db.user.create({
    data: {
      email: `${k}@example.test`, displayName: `Person ${k}`, systemRole: o.admin ? "ADMIN" : "MEMBER", status: o.status ?? "ACTIVE",
      ...(o.departmentId ? { memberships: { create: { departmentId: o.departmentId, type: o.head ? "HEAD" as const : "MEMBER" as const, isPrimary: true } } } : {}),
    },
    include: { memberships: { include: { department: true } } },
  });
}
