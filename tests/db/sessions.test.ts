import { test, after } from "node:test";
import assert from "node:assert/strict";
import { makeDepartment, makePerson } from "./setup";
import { db } from "../../lib/db";
import { isSessionStale } from "../../lib/account";
import { endSessions } from "../../lib/sessions-server";

after(() => db.$disconnect());

test("sign out everywhere: ends that person's sign-ins and half-done Google sign-ins, and nobody else's", async () => {
  const d = await makeDepartment();
  const [p, other] = [await makePerson({ departmentId: d.id }), await makePerson({ departmentId: d.id })];
  const soon = new Date(Date.now() + 60_000);
  for (const u of [p, other]) await db.googleLoginTicket.create({ data: { userId: u.id, ticketHash: `h-${u.id}`, expiresAt: soon } });
  const signedInAt = Math.floor(Date.now() / 1000) - 60;
  const load = (id: string) => db.user.findUniqueOrThrow({ where: { id }, include: { googleTickets: true } });

  const before = await load(p.id);
  assert.equal(before.sessionsRevokedAt, null, "the migration signs nobody out");
  assert.equal(isSessionStale(signedInAt, before.passwordChangedAt, before.sessionsRevokedAt), false);

  await db.$transaction((tx) => endSessions(tx, p.id));

  const [a, b] = [await load(p.id), await load(other.id)];
  assert.equal(isSessionStale(signedInAt, a.passwordChangedAt, a.sessionsRevokedAt), true);
  assert.equal(isSessionStale(Math.floor(Date.now() / 1000) + 1, a.passwordChangedAt, a.sessionsRevokedAt), false, "a new sign-in works");
  assert.equal(a.passwordHash, before.passwordHash, "the password is unchanged");
  assert.ok(a.googleTickets[0].usedAt);
  assert.equal(b.sessionsRevokedAt, null);
  assert.equal(b.googleTickets[0].usedAt, null);
});
