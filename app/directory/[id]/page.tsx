import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Pencil } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Avatar, DepartmentTags, PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";
import { canViewProfile, tenureLabel } from "@/lib/employees";

export const dynamic = "force-dynamic";
export const metadata = { title: "Profile" };

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** A person's public profile: only what the directory already lists. Private records stay in their own modules. */
export default async function Profile(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const viewer = await requireUser();
  const person = await db.user.findUnique({
    where: { id: params.id },
    select: {
      id: true, displayName: true, email: true, designation: true, joinedOn: true, status: true,
      memberships: { select: { type: true, isPrimary: true, department: { select: { name: true } } } },
    },
  });
  // A missing person and one the viewer may not see look the same.
  if (!person) notFound();
  if (!canViewProfile(viewer, person)) redirect("/directory");
  const joined = person.joinedOn?.toISOString().slice(0, 10) ?? null;
  const tenure = tenureLabel(joined, todayStr());

  return (
    <Shell>
      <PageHeader
        title={person.displayName}
        crumbs={[{ label: "Directory", href: "/directory" }, { label: person.displayName }]}
        description={person.designation ?? undefined}
        actions={viewer.systemRole === "ADMIN" && <Link className="btn ghost" href={`/admin/users/${encodeURIComponent(person.id)}`}><Pencil className="ic" aria-hidden="true" />Manage</Link>}
      />
      <div className="card">
        <div className="card-body">
          <div className="person-hero">
            <Avatar name={person.displayName} size="lg" />
            <div><b>{person.displayName}</b><span className="muted">{person.email}</span></div>
          </div>
          <dl className="props" style={{ marginTop: "1.1rem" }}>
            <div><dt>Designation</dt><dd>{person.designation ?? <span className="muted">Not set</span>}</dd></div>
            <div><dt>Departments</dt><dd><DepartmentTags memberships={person.memberships} /></dd></div>
            <div><dt>Joined</dt><dd>{joined ? <>{dateFmt.format(person.joinedOn!)}{tenure && <span className="muted"> · {tenure}</span>}</> : <span className="muted">Not set</span>}</dd></div>
            <div><dt>Status</dt><dd>{person.status === "ACTIVE" ? <span className="badge ok">Active</span> : <span className="badge off">Deactivated</span>}</dd></div>
          </dl>
        </div>
      </div>
    </Shell>
  );
}
