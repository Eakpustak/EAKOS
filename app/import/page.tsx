import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/lib/ui";
import { COLUMNS, ROW_LIMIT, type ImportKind } from "@/lib/csv-import";
import { runImport } from "./actions";
import { ImportForm } from "./import-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bulk import" };

const SECTIONS: { kind: ImportKind; title: string; noun: string; key: Parameters<typeof can>[1]; note: string }[] = [
  { kind: "people", title: "People", noun: "accounts", key: "admin.users.manage", note: "Departments and \"head of\" take department names separated by ;. Nobody gets a password: each person uses \"Forgot password?\" on the sign-in page (email must be set up), or you set a temporary password on their page." },
  { kind: "clients", title: "Clients", noun: "clients", key: "finance.records.manage", note: "A tax number shaped like a GSTIN is checked for typos; the GST state is a two-digit code (for example 29) and is filled from the GSTIN when empty." },
  { kind: "holidays", title: "Holidays", noun: "holidays", key: "hr.holidays.manage", note: "Dates as YYYY-MM-DD. Type is public, company (the default) or optional; recurring is yes or no." },
];

export default async function ImportPage() {
  const user = await requireUser();
  const mine = SECTIONS.filter((s) => can(user, s.key));
  if (mine.length === 0) redirect("/");
  return (
    <Shell>
      <PageHeader title="Bulk import" description="Add many records at once from a CSV file. If any row has a problem nothing is created, and every problem is listed." />
      <div className="stack">
        {mine.map((s) => (
          <section key={s.kind} className="card"><div className="card-body stack">
            <h2>{s.title}</h2>
            <p className="muted">Columns: <b>{COLUMNS[s.kind].required.join(", ")}</b>{COLUMNS[s.kind].optional.length ? `, ${COLUMNS[s.kind].optional.join(", ")}` : ""}. Up to {ROW_LIMIT[s.kind]} rows. {s.note} Existing records are never changed.</p>
            <ImportForm kind={s.kind} action={runImport} noun={s.noun} />
          </div></section>
        ))}
      </div>
    </Shell>
  );
}
