import { db } from "./db";
import { loadQueueCounts } from "./approvals-server";
import { addDays } from "./notification-center";
import { escapeDiscord } from "./discord-dm";
import { say, type Answer, type CommandContext } from "./discord-interactions";
import { milestoneProgress, OPEN_PROJECT_STATUSES, projectStatusLabel, visibleProjectWhere } from "./projects";
import { ServiceError } from "./services/errors";
import * as tasks from "./services/tasks";
import { saveUpdate, todaysUpdate } from "./services/updates";
import { ackPending } from "./task-ack";
import { MAX_UPDATE_TEXT } from "./work-updates";
import { fmtDate, isOverdue, OPEN_STATUSES, PRIORITIES, STATUS_LABEL, todayStr, type SessionUser } from "./tasks";

/**
 * What each Discord command, button and form does. No rules here: reads use the same filters as the pages, and every change goes through
 * lib/services with the person's own current rights. Every answer is visible only to the person who asked.
 */
const STR = 3, USER = 6;
const text = (name: string, description: string, required = false, extra: object = {}) => ({ type: STR, name, description, required, ...extra });

/** Registered on the company server only. */
export const COMMANDS = [
  { name: "help", description: "What you can do from Discord" },
  { name: "mytasks", description: "Your open tasks" },
  { name: "task", description: "Create a task", options: [
    text("title", "What needs doing", true, { max_length: 200 }),
    { type: USER, name: "for", description: "Who does it (leave empty for yourself)", required: false },
    text("due", "Due date, like 2027-03-31"),
    text("priority", "How urgent it is", false, { choices: PRIORITIES.map((p) => ({ name: p.charAt(0) + p.slice(1).toLowerCase(), value: p })) }),
    text("details", "More about it", false, { max_length: 2000 }),
  ] },
  { name: "blocker", description: "Say what is stopping one of your tasks", options: [
    text("task", "Which task", true, { autocomplete: true }),
    text("reason", "What is stopping it", true, { min_length: 3, max_length: 500 }),
  ] },
  { name: "deadline", description: "What you have due in the next two weeks" },
  { name: "project", description: "Where a project stands", options: [text("name", "Which project", true, { autocomplete: true })] },
  { name: "approval", description: "How many decisions are waiting for you" },
  { name: "report", description: "Write or change today's work update" },
].map((c) => ({ ...c, type: 1, contexts: [0, 1] }));

const HELP = [
  "**From Discord you can use:**", "`/mytasks` your open tasks", "`/task` create a task", "`/blocker` say what is stopping a task",
  "`/deadline` what is due soon", "`/project` where a project stands", "`/approval` decisions waiting for you (you decide in EAK OS)",
  "`/report` write today's work update",
  "Only you can see the answers.",
].join("\n");

const link = (base: string, path: string, label: string) => `[${escapeDiscord(label)}](${base}${path})`;
const row = (...components: object[]) => ({ type: 1, components });
const openButton = (base: string, path: string) => ({ type: 2, style: 5, label: "Open in EAK OS", url: `${base}${path}` });

type Option = { name?: unknown; value?: unknown; focused?: unknown };
const options = (c: CommandContext): Option[] => (Array.isArray(c.interaction.data?.options) ? (c.interaction.data!.options as Option[]) : []);
const option = (c: CommandContext, name: string): string => {
  const v = options(c).find((o) => o.name === name)?.value;
  return typeof v === "string" ? v : "";
};

const myOpenTasks = (user: SessionUser) => ({ assigneeId: user.id, status: { in: [...OPEN_STATUSES] } });
const due = (t: { dueAt: Date | null; status: string }) => (t.dueAt ? `, ${isOverdue(t) ? "**overdue** since" : "due"} ${fmtDate(t.dueAt)}` : "");

async function myTasks(c: CommandContext): Promise<Answer> {
  const where = myOpenTasks(c.user);
  const [rows, total] = await Promise.all([
    db.task.findMany({ where, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 10 }),
    db.task.count({ where }),
  ]);
  if (!total) return say("You have no open tasks.");
  const lines = rows.map((t) => `• ${link(c.base, `/tasks/${t.id}`, t.title.slice(0, 80))} (${STATUS_LABEL[t.status].toLowerCase()}${due(t)})${ackPending(t) ? " **new**" : ""}`);
  return say(`**Your open tasks (${total})**\n${lines.join("\n")}${total > rows.length ? `\nand ${total - rows.length} more in EAK OS` : ""}`, [row(openButton(c.base, "/tasks"))]);
}

/** The department to file work under: one both people belong to, the actor's primary first. The service makes the real decision. */
export function sharedDepartment(actor: { memberships: { departmentId: string; isPrimary: boolean }[] }, other: { memberships: { departmentId: string }[] }): string | undefined {
  const theirs = new Set(other.memberships.map((m) => m.departmentId));
  return [...actor.memberships].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).find((m) => theirs.has(m.departmentId))?.departmentId;
}

async function createTask(c: CommandContext): Promise<Answer> {
  const forId = option(c, "for");
  let assignee: { id: string; displayName: string } = c.user, departmentId: string | undefined;
  if (forId) {
    const l = await db.discordUserLink.findUnique({ where: { discordUserId: forId }, select: { user: { select: { id: true, displayName: true, memberships: { select: { departmentId: true } } } } } });
    if (!l) return say("That person has not linked their Discord account. Create the task in EAK OS instead.", [row(openButton(c.base, "/tasks/new"))]);
    if (l.user.id !== c.user.id) {
      assignee = l.user;
      departmentId = sharedDepartment(c.user, l.user);
      if (!departmentId) return say("You and that person are not in the same department. Use EAK OS to hand work to another department.");
    }
  }
  const r = await tasks.createTask(c.user, {
    title: option(c, "title"), description: option(c, "details"), assigneeId: assignee.id, departmentId,
    priority: option(c, "priority") || "NORMAL", dueAt: option(c, "due") || undefined, clientToken: `discord:${c.interaction.id}`,
  });
  return say(`Task created${assignee.id === c.user.id ? "" : ` for ${escapeDiscord(assignee.displayName)}`}.`, [row(openButton(c.base, `/tasks/${r.taskId}`))]);
}

async function block(c: CommandContext, taskId: string, reason: string): Promise<Answer> {
  const { changed } = await tasks.changeTaskStatus(c.user, taskId, { status: "BLOCKED", reason });
  return say(changed ? "Marked as blocked. The people on this task have been told." : "This task was already blocked. Add a comment in EAK OS to say more.", [row(openButton(c.base, `/tasks/${taskId}`))]);
}

async function deadlines(c: CommandContext): Promise<Answer> {
  const until = new Date(`${addDays(todayStr(), 14)}T00:00:00.000Z`);
  const [mine, milestones] = await Promise.all([
    db.task.findMany({ where: { ...myOpenTasks(c.user), dueAt: { not: null, lte: until } }, orderBy: { dueAt: "asc" }, take: 12 }),
    db.milestone.findMany({
      where: { status: "OPEN", dueAt: { not: null, lte: until }, project: { status: { in: OPEN_PROJECT_STATUSES }, OR: [{ ownerId: c.user.id }, { members: { some: { userId: c.user.id } } }] } },
      orderBy: { dueAt: "asc" }, take: 8, include: { project: { select: { id: true, name: true } } },
    }),
  ]);
  if (!mine.length && !milestones.length) return say("Nothing of yours is due in the next two weeks.");
  return say([
    ...(mine.length ? ["**Tasks**", ...mine.map((t) => `• ${link(c.base, `/tasks/${t.id}`, t.title.slice(0, 70))}${due(t)}`)] : []),
    ...(milestones.length ? ["**Project milestones**", ...milestones.map((m) => `• ${link(c.base, `/projects/${m.project.id}`, m.project.name.slice(0, 50))}: ${escapeDiscord(m.title.slice(0, 60))}, due ${fmtDate(m.dueAt)}`)] : []),
  ].join("\n"));
}

async function project(c: CommandContext): Promise<Answer> {
  const wanted = option(c, "name");
  const seen = visibleProjectWhere(c.user);
  const include = { owner: { select: { displayName: true } }, milestones: { select: { status: true } } };
  // A suggestion sends the id; someone who types the name instead is understood too.
  const p = (await db.project.findFirst({ where: { AND: [seen, { id: wanted }] }, include }))
    ?? (wanted ? await db.project.findFirst({ where: { AND: [seen, { name: { equals: wanted, mode: "insensitive" } }] }, include }) : null);
  if (!p) return say("No project of yours has that name.");
  const m = milestoneProgress(p.milestones);
  return say(`**${escapeDiscord(p.name)}**\n${projectStatusLabel(p.status)}, led by ${escapeDiscord(p.owner.displayName)}\n${m.total ? `${m.done} of ${m.total} milestones done` : "No milestones yet"}${p.dueAt ? `\nDue ${fmtDate(p.dueAt)}` : ""}`, [row(openButton(c.base, `/projects/${p.id}`))]);
}

async function approvals(c: CommandContext): Promise<Answer> {
  const { queues, counts } = await loadQueueCounts(c.user);
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return say("No decisions are waiting for you.");
  // Numbers only: who asked, and for what, stays in EAK OS.
  return say(`${total} ${total === 1 ? "decision is" : "decisions are"} waiting for you${queues.length > 1 ? ` in ${counts.filter(Boolean).length} ${counts.filter(Boolean).length === 1 ? "list" : "lists"}` : ""}. Open EAK OS to read and decide.`, [row(openButton(c.base, "/approvals"))]);
}

const blockForm = (taskId: string): Answer => ({
  type: 9,
  data: { custom_id: `task:block:${taskId}`, title: "What is stopping you?", components: [{ type: 18, label: "Reason", description: "The people on this task will see it in EAK OS.", component: { type: 4, custom_id: "reason", style: 2, min_length: 3, max_length: 500, required: true } }] },
});

/** Filled in with what was already written today, so that saving again does not lose it. */
async function reportForm(c: CommandContext): Promise<Answer> {
  const now = await todaysUpdate(c.user.id);
  const box = (custom_id: string, label: string, value: string | null | undefined, required: boolean, description?: string) => ({
    type: 18, label, ...(description ? { description } : {}), component: { type: 4, custom_id, style: 2, max_length: MAX_UPDATE_TEXT, required, ...(required ? { min_length: 3 } : {}), ...(value ? { value } : {}) },
  });
  return { type: 9, data: { custom_id: "report:save", title: "Today's work update", components: [
    box("done", "What did you get done today?", now?.done, true, "You and your department head can read this in EAK OS."), box("next", "What is next?", now?.next, false), box("blockers", "Is anything in the way?", now?.blockers, false),
  ] } };
}

/** The value of one field of a submitted form, wherever Discord nests it. */
export function formValue(components: unknown, id: string): string {
  const all = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.flatMap(all) : x && typeof x === "object" ? [x as Record<string, unknown>, ...all((x as Record<string, unknown>).component), ...all((x as Record<string, unknown>).components)] : []);
  const v = all(components).find((f) => f.custom_id === id)?.value;
  return typeof v === "string" ? v : "";
}

async function dispatch(c: CommandContext): Promise<Answer> {
  const { type, data } = c.interaction;
  if (type === 2) {
    switch (data?.name) {
      case "help": return say(HELP);
      case "mytasks": return myTasks(c);
      case "task": return createTask(c);
      case "blocker": return block(c, option(c, "task"), option(c, "reason"));
      case "deadline": return deadlines(c);
      case "project": return project(c);
      case "approval": return approvals(c);
      case "report": return reportForm(c);
    }
  }
  const [area, action, id, extra] = String(data?.custom_id ?? "").split(":");
  if (area === "task" && id && !extra && /^[a-z0-9]{10,40}$/i.test(id)) {
    if (type === 3 && action === "ack") {
      const { changed } = await tasks.acknowledgeTask(c.user, id);
      return say(changed ? "Thanks. The person who gave you this task has been told." : "Already confirmed.");
    }
    if (type === 3 && action === "block") { await tasks.getTaskFor(c.user, id); return blockForm(id); }
    if (type === 5 && action === "block") return block(c, id, formValue(data?.components, "reason"));
  }
  if (type === 5 && data?.custom_id === "report:save") {
    const v = (id: string) => formValue(data.components, id);
    await saveUpdate(c.user, { done: v("done"), next: v("next"), blockers: v("blockers") });
    return say("Saved. You can change it until the day ends.", [row(openButton(c.base, "/updates"))]);
  }
  return say("EAK OS does not know that command. Try /help.");
}

/** A refusal by the service (not yours, not found, bad date) is an answer, not a failure. */
export async function runCommand(c: CommandContext): Promise<Answer> {
  try {
    return await dispatch(c);
  } catch (e) {
    if (e instanceof ServiceError && e.code !== "FAILED") return say(escapeDiscord(e.message));
    throw e;
  }
}

/** Suggestions while typing: only the person's own open tasks, and only projects they may open. */
export async function suggest(c: CommandContext): Promise<Answer> {
  const typed = String(options(c).find((o) => o.focused)?.value ?? "").trim().slice(0, 100);
  const like = { contains: typed, mode: "insensitive" as const };
  let choices: { name: string; value: string }[] = [];
  if (c.interaction.data?.name === "blocker") {
    choices = (await db.task.findMany({ where: { ...myOpenTasks(c.user), title: like }, orderBy: { updatedAt: "desc" }, take: 25, select: { id: true, title: true } })).map((t) => ({ name: t.title.slice(0, 100), value: t.id }));
  } else if (c.interaction.data?.name === "project") {
    choices = (await db.project.findMany({ where: { AND: [visibleProjectWhere(c.user), { name: like }] }, orderBy: { updatedAt: "desc" }, take: 25, select: { id: true, name: true } })).map((p) => ({ name: p.name.slice(0, 100), value: p.id }));
  }
  return { type: 8, data: { choices } };
}
