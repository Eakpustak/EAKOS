import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lead" };

/**
 * V3 slice 2.2: a lead is now opened as a deal. Old links, bookmarks and the lead actions' own redirects
 * (`/leads/<id>?ok=` and `?error=`) land here and are forwarded, keeping the message. No data is read here, so the
 * deal page alone decides whether the viewer may see it, with the same answer for a missing and a forbidden id.
 */
export default async function LeadRedirect(
 props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
 const searchParams = await props.searchParams;
 const params = await props.params;
 const q = new URLSearchParams();
 if (searchParams.error) q.set("error", searchParams.error);
 if (searchParams.ok) q.set("ok", searchParams.ok);
 const qs = q.toString();
 redirect(`/deals/${encodeURIComponent(params.id)}${qs ? `?${qs}` : ""}`);
}
