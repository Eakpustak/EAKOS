import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { db } from "../../lib/db";
import { runCommand, suggest } from "../../lib/discord-commands";
import { handleInteraction, LEASE_MS, tidyInteractions, type Answer, type Interaction, type InteractionConfig, type InteractionDeps } from "../../lib/discord-interactions";
import * as tasks from "../../lib/services/tasks";
import type { SessionUser } from "../../lib/tasks";

// Discord commands against a real PostgreSQL: who is asking, repeats, crashes, and what each command does.

after(() => db.$disconnect());
const cfg: InteractionConfig = { applicationId: "1".repeat(18), clientSecret: "s", botToken: "b", guildId: "2".repeat(18), redirectUri: "https://x.test/cb", base: "https://x.test", publicKey: "0".repeat(64) };
const flake = () => `5${String(randomInt(1e8, 1e9 - 1))}${String(randomInt(1e8, 1e9 - 1))}`;
const deps = (over: Partial<InteractionDeps> = {}): InteractionDeps => ({ cfg, handle: runCommand, suggest, followUp: async () => { throw new Error("not late"); }, answerWithinMs: 20_000, ...over });
const said = (a: Answer | null) => String(a?.data?.content ?? "");

async function linked(o: Parameters<typeof makePerson>[0] = {}) {
  const p = await makePerson(o), discordId = flake();
  await db.discordUserLink.create({ data: { userId: p.id, discordUserId: discordId, discordName: "A" } });
  return { ...p, discordId };
}
const cmd = (discordId: string, name: string, options: Record<string, string> = {}, over: Partial<Interaction> = {}): Interaction => ({
  id: flake(), type: 2, application_id: cfg.applicationId, token: "tok", guild_id: cfg.guildId, member: { user: { id: discordId } },
  data: { name, options: Object.entries(options).map(([n, value]) => ({ name: n, value, focused: over.type === 4 })) }, ...over,
});
const press = (discordId: string, custom_id: string, type = 3, components?: unknown): Interaction => ({ id: flake(), type, application_id: cfg.applicationId, token: "tok", user: { id: discordId }, data: { custom_id, components } });

async function team() {
  const d = await makeDepartment();
  const [head, asha, ravi] = [await linked({ departmentId: d.id, head: true }), await linked({ departmentId: d.id }), await linked({ departmentId: d.id })];
  const { taskId } = await tasks.createTask(head as unknown as SessionUser, { title: "Print *covers*", assigneeId: asha.id, departmentId: d.id, priority: "NORMAL", clientToken: `t-${flake()}` });
  return { d, head, asha, ravi, taskId };
}

test("discord: unlinked, deactivated and temporary-password people are refused; nothing is written", async () => {
  const [gone, temp] = [await linked(), await linked()];
  await db.user.update({ where: { id: gone.id }, data: { status: "DEACTIVATED" } });
  await db.user.update({ where: { id: temp.id }, data: { mustChangePassword: true } });
  for (const id of [flake(), gone.discordId, temp.discordId]) {
    assert.match(said(await handleInteraction(cmd(id, "task", { title: "x" }), deps())), /not linked/);
    assert.equal(await db.discordInteraction.count({ where: { discordUserId: id } }), 0);
  }
  assert.equal(await db.task.count({ where: { creatorId: { in: [gone.id, temp.id] } } }), 0);
});

test("discord /task: creates once however often Discord repeats it, even at the same moment", async () => {
  const s = await team();
  const i = cmd(s.asha.discordId, "task", { title: "Call the printer", for: s.ravi.discordId, due: "2027-05-01" });
  const [a, b] = await Promise.all([handleInteraction(i, deps()), handleInteraction(i, deps())]);
  assert.ok([a, b].some((x) => /Task created for/.test(said(x))));
  const again = await handleInteraction(i, deps({ handle: async () => { throw new Error("must not run again"); } }));
  assert.match(said(again), /Task created for/);
  const made = await db.task.findMany({ where: { creatorId: s.asha.id, title: "Call the printer" } });
  assert.deepEqual(made.map((t) => [t.assigneeId, t.departmentId, t.ackRequired]), [[s.ravi.id, s.d.id, true]]);
});

test("discord /task: the same rules as the website", async () => {
  const s = await team(), stranger = await linked({ departmentId: (await makeDepartment()).id });
  const run = async (o: Record<string, string>) => said(await handleInteraction(cmd(s.asha.discordId, "task", o), deps()));
  assert.match(await run({ title: "x", for: stranger.discordId }), /not in the same department/);
  assert.match(await run({ title: "x", for: flake() }), /has not linked/);
  assert.match(await run({ title: "x", due: "31 March" }), /Due date is not valid/);
  assert.match(await run({ title: "  " }), /Title is required/);
  assert.equal(await db.task.count({ where: { creatorId: s.asha.id } }), 0);
});

test("discord: a crash halfway is taken over after the lease, and the finished work is not done twice", async () => {
  const s = await team();
  const i = cmd(s.asha.discordId, "task", { title: "Survives a crash" });
  // The first process creates the task and dies before it can record the answer.
  void handleInteraction(i, deps({ handle: async (c) => { await runCommand(c); return new Promise<Answer>(() => {}); }, answerWithinMs: 60_000 }));
  while ((await db.task.count({ where: { creatorId: s.asha.id } })) === 0) await new Promise((r) => setTimeout(r, 10));
  assert.match(said(await handleInteraction(i, deps())), /Still working/);
  const later = () => new Date(Date.now() + LEASE_MS + 1000);
  assert.match(said(await handleInteraction(i, deps({ now: later }))), /Task created/);
  assert.equal(await db.task.count({ where: { creatorId: s.asha.id } }), 1);
  assert.equal((await db.discordInteraction.findUniqueOrThrow({ where: { id: i.id } })).state, "COMPLETED");
});

test("discord: a failing command says so, can be repeated, and gives up after three tries", async () => {
  const p = await linked(), i = cmd(p.discordId, "help");
  let ran = 0;
  const broken = deps({ handle: async () => { ran += 1; throw new Error("private detail"); } });
  for (let n = 0; n < 5; n += 1) assert.match(said(await handleInteraction(i, broken)), /did not work/);
  assert.equal(ran, 3);
  const row = await db.discordInteraction.findUniqueOrThrow({ where: { id: i.id } });
  assert.deepEqual([row.state, row.result], ["FAILED", null]);
});

test("discord: slow work answers 'working on it' first and sends the result after", async () => {
  const p = await linked(), sent: string[] = [];
  let done!: () => void;
  const arrived = new Promise<void>((r) => { done = r; });
  const a = await handleInteraction(cmd(p.discordId, "help"), deps({
    handle: async (c) => { await new Promise((r) => setTimeout(r, 80)); return runCommand(c); }, answerWithinMs: 10,
    followUp: async (_i, x) => { sent.push(said(x)); done(); },
  }));
  assert.deepEqual(a, { type: 5, data: { flags: 64 } });
  await arrived;
  assert.match(sent[0], /mytasks/);
});

test("discord buttons: only the owner can confirm or block, on their own task", async () => {
  const s = await team();
  assert.match(said(await handleInteraction(press(s.ravi.discordId, `task:ack:${s.taskId}`), deps())), /does not exist, or you cannot open it/);
  assert.match(said(await handleInteraction(press(s.head.discordId, `task:ack:${s.taskId}`), deps())), /Only the owner/);
  assert.match(said(await handleInteraction(press(s.asha.discordId, `task:ack:${s.taskId}`), deps())), /has been told/);
  assert.match(said(await handleInteraction(press(s.asha.discordId, `task:ack:${s.taskId}`), deps())), /Already confirmed/);
  assert.equal((await handleInteraction(press(s.asha.discordId, `task:block:${s.taskId}`), deps()))?.type, 9, "opens a form");
  assert.equal((await handleInteraction(press(s.ravi.discordId, `task:block:${s.taskId}`), deps()))?.type, 4, "no form for a stranger");
  const form = (v: string) => [{ type: 18, component: { type: 4, custom_id: "reason", value: v } }];
  assert.match(said(await handleInteraction(press(s.asha.discordId, `task:block:${s.taskId}`, 5, form("x")), deps())), /needs a reason/);
  assert.match(said(await handleInteraction(press(s.asha.discordId, `task:block:${s.taskId}`, 5, form("No paper left")), deps())), /Marked as blocked/);
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: s.taskId } })).status, "BLOCKED");
  assert.match(said(await handleInteraction(press(s.asha.discordId, "task:delete:whatever123"), deps())), /does not know/);
});

test("discord lists and suggestions: only what this person may see, with formatting shown as text", async () => {
  const s = await team();
  const mine = said(await handleInteraction(cmd(s.asha.discordId, "mytasks"), deps()));
  assert.ok(mine.includes("Print \\*covers\\*") && mine.includes(`https://x.test/tasks/${s.taskId}`));
  assert.match(said(await handleInteraction(cmd(s.ravi.discordId, "mytasks"), deps())), /no open tasks/);
  const project = await db.project.create({ data: { name: `Atlas ${s.d.id}`, departmentId: s.d.id, ownerId: s.asha.id, createdById: s.asha.id, status: "ACTIVE", dueAt: new Date(), milestones: { create: { title: "Proofs", dueAt: new Date() } } } });
  const names = async (who: string, name: string, option: string) => ((await handleInteraction(cmd(who, name, { [option]: "" }, { type: 4 }), deps()))!.data!.choices as { value: string }[]).map((c) => c.value);
  assert.deepEqual(await names(s.asha.discordId, "blocker", "task"), [s.taskId]);
  assert.deepEqual(await names(s.ravi.discordId, "blocker", "task"), []);
  assert.deepEqual(await names(s.asha.discordId, "project", "name"), [project.id]);
  assert.deepEqual(await names(s.ravi.discordId, "project", "name"), []);
  assert.deepEqual(await names(flake(), "project", "name"), []);
  assert.match(said(await handleInteraction(cmd(s.asha.discordId, "project", { name: project.id }), deps())), /0 of 1 milestones/);
  assert.match(said(await handleInteraction(cmd(s.ravi.discordId, "project", { name: project.id }), deps())), /No project of yours/);
  assert.match(said(await handleInteraction(cmd(s.asha.discordId, "deadline"), deps())), /Proofs/);
  assert.match(said(await handleInteraction(cmd(s.ravi.discordId, "deadline"), deps())), /Nothing of yours/);
});

test("discord /approval: a number only, for the person who decides", async () => {
  const s = await team();
  await db.leaveRequest.create({ data: { requesterId: s.asha.id, leaveType: "Sick", startDate: new Date(), endDate: new Date(), reason: "Fever", approverDepartmentId: s.d.id } });
  const a = said(await handleInteraction(cmd(s.head.discordId, "approval"), deps()));
  assert.match(a, /1 decision is waiting/);
  assert.doesNotMatch(a, /leave|sick|fever/i);
  assert.match(said(await handleInteraction(cmd(s.ravi.discordId, "approval"), deps())), /No decisions/);
});

test("discord: a flood is slowed down, and old requests are cleared", async () => {
  const p = await linked();
  await db.discordInteraction.createMany({ data: Array.from({ length: 20 }, () => ({ id: flake(), discordUserId: p.discordId, kind: "2:help" })) });
  assert.match(said(await handleInteraction(cmd(p.discordId, "help"), deps())), /Wait a minute/);
  await tidyInteractions(new Date(Date.now() + 20 * 60_000));
  assert.equal(await db.discordInteraction.count({ where: { discordUserId: p.discordId, state: "FAILED" } }), 20);
  await tidyInteractions(new Date(Date.now() + 2 * 86_400_000));
  assert.equal(await db.discordInteraction.count({ where: { discordUserId: p.discordId } }), 0);
});
