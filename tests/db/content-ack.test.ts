import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { loadMyWork } from "../../lib/my-work-server";
import * as content from "../../lib/services/content";
import { ServiceError } from "../../lib/services/errors";

// "I have read this" on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string) => (e: unknown) => e instanceof ServiceError && e.code === code;
async function scene() {
  const d = await makeDepartment();
  const [head, asha, ravi, outsider] = [await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id }), await makePerson({ departmentId: d.id }), await makePerson({ departmentId: (await makeDepartment()).id })];
  await makePerson({ departmentId: d.id, status: "DEACTIVATED" });
  const item = await db.contentItem.create({ data: { type: "POLICY", title: "Travel policy", body: "x", status: "PUBLISHED", audienceScope: "DEPARTMENTS", authorId: head.id, publisherId: head.id, publishedAt: new Date(), audiences: { create: { departmentId: d.id } } } });
  return { head, asha, ravi, outsider, id: item.id };
}
type Viewer = Parameters<typeof loadMyWork>[0];
const toRead = async (u: unknown) => (await loadMyWork(u as Viewer)).items.filter((i) => i.kind === "read").map((i) => i.key);

test("confirming: asked once, saved once, shown to publishers only", async () => {
  const s = await scene();
  assert.deepEqual(await content.confirmRead(s.asha, s.id, 1), { changed: false }, "nobody asked yet");
  assert.equal(await content.readReport(s.head, s.id), null);
  await assert.rejects(content.askToConfirm(s.asha, s.id), refused("FORBIDDEN"));
  assert.deepEqual(await content.askToConfirm(s.head, s.id), { changed: true, asked: 2 });
  assert.deepEqual(await content.askToConfirm(s.head, s.id), { changed: false, asked: 0 });
  assert.deepEqual((await db.notification.findMany({ where: { contentId: s.id } })).map((n) => n.userId).sort(), [s.asha.id, s.ravi.id].sort());
  assert.deepEqual(await toRead(s.asha), [`rd-${s.id}`]);

  const twice = await Promise.all([content.confirmRead(s.asha, s.id, 1), content.confirmRead(s.asha, s.id, 1)]);
  assert.equal(twice.filter((r) => r.changed).length, 1);
  assert.equal(await db.auditEvent.count({ where: { resourceId: s.id, action: "content.confirmed" } }), 1);
  assert.deepEqual(await toRead(s.asha), []);
  assert.deepEqual(await content.readReport(s.head, s.id), { total: 3, waiting: [s.head.displayName, s.ravi.displayName].sort((a, b) => a.localeCompare(b)) });
  assert.equal(await content.readReport(s.asha, s.id), null);
  await assert.rejects(content.confirmRead(s.outsider, s.id, 1), refused("NOT_FOUND"));
  assert.ok(!(await toRead(s.outsider)).includes(`rd-${s.id}`));
});

test("a new version: earlier confirmations count until people are asked again", async () => {
  const s = await scene();
  await content.askToConfirm(s.head, s.id);
  await content.confirmRead(s.asha, s.id, 1);
  await db.contentItem.update({ where: { id: s.id }, data: { version: 2 } });
  assert.deepEqual(await toRead(s.asha), []);
  await assert.rejects(content.confirmRead(s.ravi, s.id, 1), refused("STALE"), "had the old text on screen");
  assert.deepEqual(await content.askToConfirm(s.head, s.id), { changed: true, asked: 2 });
  assert.deepEqual(await toRead(s.asha), [`rd-${s.id}`]);
  assert.deepEqual(await content.confirmRead(s.asha, s.id, 2), { changed: true });
  assert.deepEqual(await content.stopAskingToConfirm(s.head, s.id), { changed: true });
  assert.deepEqual(await toRead(s.ravi), []);
  assert.equal(await db.contentAcknowledgement.count({ where: { contentId: s.id } }), 2, "history is kept");
});
