import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { db } from "../../lib/db";
import { runCommand } from "../../lib/discord-commands";
import type { CommandContext } from "../../lib/discord-interactions";
import { ServiceError } from "../../lib/services/errors";
import { saveUpdate, todaysUpdate } from "../../lib/services/updates";
import { visibleUpdateWhere } from "../../lib/work-updates";

// Work updates on a real PostgreSQL, from the service and from Discord.

after(() => db.$disconnect());
const invalid = (e: unknown) => e instanceof ServiceError && e.code === "INVALID";

test("one per day, changed in place; readable by the author and their head", async () => {
  const [d, e] = [await makeDepartment(), await makeDepartment()];
  const [asha, head, peer, otherHead, admin] = [await makePerson({ departmentId: d.id }), await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id }), await makePerson({ departmentId: e.id, head: true }), await makePerson({ admin: true })];
  await assert.rejects(saveUpdate(asha, { done: " ", next: "", blockers: "" }), invalid);
  await assert.rejects(saveUpdate(asha, { done: "x".repeat(1001), next: "", blockers: "" }), invalid);
  await Promise.all([saveUpdate(asha, { done: "Edited chapter 2", next: "", blockers: "" }), saveUpdate(asha, { done: "Edited chapter 2", next: "", blockers: "" })]);
  await saveUpdate(asha, { done: "Edited chapters 2 and 3", next: "Chapter 4", blockers: "" });
  const rows = await db.workUpdate.findMany({ where: { userId: asha.id } });
  assert.deepEqual(rows.map((r) => [r.done, r.next, r.blockers]), [["Edited chapters 2 and 3", "Chapter 4", null]]);
  const sees = async (u: typeof asha) => db.workUpdate.count({ where: { AND: [visibleUpdateWhere(u), { userId: asha.id }] } });
  assert.deepEqual(await Promise.all([asha, head, peer, otherHead, admin].map(sees)), [1, 1, 0, 0, 0]);
  await assert.rejects(db.workUpdate.update({ where: { id: rows[0].id }, data: { day: new Date("2027-01-01T10:00:00Z") } }), /WorkUpdate_day_chk/);
});

test("discord /report: the form holds today's text, and sending it saves the update", async () => {
  const user = await makePerson({ departmentId: (await makeDepartment()).id });
  const run = (type: number, data: Record<string, unknown>) => runCommand({ user, base: "https://x.test", interaction: { id: String(randomInt(1e9)), type, application_id: "1", token: "t", data } } as unknown as CommandContext);
  const send = (done: string) => run(5, { custom_id: "report:save", components: [{ type: 18, component: { custom_id: "done", value: done } }, { type: 18, component: { custom_id: "next", value: "" } }] });
  assert.equal((await run(2, { name: "report" })).type, 9);
  assert.match(String((await send("Called two schools")).data?.content), /^Saved/);
  assert.equal((await todaysUpdate(user.id))?.done, "Called two schools");
  assert.match(JSON.stringify(await run(2, { name: "report" })), /"value":"Called two schools"/);
  assert.match(String((await send("")).data?.content), /Say what you worked on/);
});
