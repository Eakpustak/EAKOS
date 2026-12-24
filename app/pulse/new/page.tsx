import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { canWritePulse, isPulseAdmin } from "@/lib/pulse";
import { isPulseContributor } from "@/lib/pulse-server";
import { PulseForm, type PulseFormValues } from "@/lib/pulse-ui";
import { loadPulseFormOptions } from "@/lib/pulse-form-data";
import { todayStr } from "@/lib/tasks";
import { savePulse } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New company update" };

export default async function NewPulse(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!canWritePulse(user, await isPulseContributor(user.id))) redirect("/pulse");
  const opts = await loadPulseFormOptions(user);
  return (
    <Shell>
      <PageHeader title="New company update" crumbs={[{ label: "Company Pulse", href: "/pulse" }, { label: "Manage", href: "/pulse/manage" }, { label: "New" }]}
        description="Write for the whole company: what happened, in plain business terms." />
      <Flash error={searchParams.error} />
      <PulseForm action={savePulse} values={searchParams as PulseFormValues} token={searchParams.clientToken || randomUUID()}
        canPublish={isPulseAdmin(user)} projects={opts.projects} clients={opts.clients} departments={opts.departments} today={todayStr()} />
    </Shell>
  );
}
