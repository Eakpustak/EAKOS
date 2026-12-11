"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { todayStr } from "@/lib/tasks";
import { isOpen, parsePollForm } from "@/lib/polls";

const g = (f: FormData, k: string) => String(f.get(k) ?? "");
function back(kind: "error" | "ok", msg: string): never {
  redirect(`/polls?${kind}=${encodeURIComponent(msg)}`);
}

export async function createPoll(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "content.polls.manage")) back("error", "You cannot create polls.");
  const v = parsePollForm({ question: g(formData, "question"), options: g(formData, "options"), closesOn: g(formData, "closesOn"), anonymous: formData.get("anonymous") === "on", showResults: formData.get("showResults") === "on" }, todayStr());
  if (!v.ok) back("error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  await db.$transaction(async (tx) => {
    const p = await tx.poll.create({ data: { question: ok.question, anonymous: ok.anonymous, showResults: ok.showResults, closesAt: ok.closesAt, createdById: user.id, options: { create: ok.options.map((label, position) => ({ label, position })) } } });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: "poll.create", resourceType: "poll", resourceId: p.id, outcome: "success" } });
  });
  revalidatePath("/polls");
  back("ok", "Poll published.");
}

/** One vote per person, final. The unique key enforces it even under a double click. */
export async function vote(formData: FormData) {
  const user = await requireUser();
  const poll = await db.poll.findUnique({ where: { id: g(formData, "pollId") }, include: { options: { select: { id: true } } } });
  if (!poll) back("error", "That poll no longer exists.");
  if (!isOpen(poll!, new Date())) back("error", "That poll is closed.");
  const optionId = g(formData, "optionId");
  if (!poll!.options.some((o) => o.id === optionId)) back("error", "Choose one of the options.");
  try {
    await db.pollVote.create({ data: { pollId: poll!.id, optionId, userId: user.id } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("error", "You already voted in this poll.");
    throw e;
  }
  revalidatePath("/polls");
  back("ok", "Thanks, your vote is in.");
}

export async function closePoll(formData: FormData) {
  const user = await requireUser();
  const poll = await db.poll.findUnique({ where: { id: g(formData, "pollId") } });
  if (!poll || poll.createdById !== user.id) back("error", "Only the person who created a poll can close it.");
  await db.poll.updateMany({ where: { id: poll!.id, closedAt: null }, data: { closedAt: new Date() } });
  revalidatePath("/polls");
  back("ok", "Poll closed.");
}
