import { can } from "@/lib/permissions";
import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { CONTENT_TYPES, TYPE_LABEL_PLURAL, headDepartmentIds, visibleContentWhere } from "@/lib/hub";
import { ContentList } from "@/lib/hub-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company hub" };
const PAGE_SIZE = 20;
type SP = Record<string, string | string[] | undefined>;

export default async function Hub(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const manage = can(user, "content.author") || headDepartmentIds(user).length > 0;
  const views: [string, string][] = [["live", "Published"], ...(manage ? [["draft", "Drafts"], ["archived", "Archived"]] as [string, string][] : [])];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "live";
  const type = (CONTENT_TYPES as readonly string[]).includes(param(searchParams.type)) ? param(searchParams.type) : "";
  const page = pageParam(searchParams.page);
  const status = view === "draft" ? "DRAFT" : view === "archived" ? "ARCHIVED" : "PUBLISHED";
  // Visibility is always applied first: drafts and other departments' items only reach people entitled to them.
  const where: Prisma.ContentItemWhereInput = { AND: [visibleContentWhere(user), { status }, ...(type ? [{ type: type as (typeof CONTENT_TYPES)[number] }] : [])] };
  const [total, rows] = await Promise.all([
    db.contentItem.count({ where }),
    db.contentItem.findMany({
      where, orderBy: status === "PUBLISHED" ? [{ publishedAt: "desc" }] : [{ updatedAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: {
        id: true, type: true, title: true, body: true, status: true, resourceUrl: true, audienceScope: true, publishedAt: true, updatedAt: true,
        author: { select: { displayName: true } }, audiences: { select: { department: { select: { name: true } } } },
      },
    }),
  ]);
  return (
    <Shell>
      <PageHeader title="Company hub" description="Announcements, policies and shared resources, addressed to everyone or to specific departments."
        actions={can(user, "content.author") && <Link className="btn" href="/hub/new"><Plus className="ic" aria-hidden="true" />New item</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Hub state" items={views.map(([k, l]) => ({ label: l, href: listHref("/hub", { view: k === "live" ? "" : k, type }), active: k === view }))} />
      <Segmented label="Content type" items={[{ label: "All types", href: listHref("/hub", { view: view === "live" ? "" : view }), active: !type }, ...CONTENT_TYPES.map((t) => ({ label: TYPE_LABEL_PLURAL[t], href: listHref("/hub", { view: view === "live" ? "" : view, type: t }), active: type === t }))]} />
      <div style={{ marginTop: ".9rem" }}>
        <ContentList rows={rows} showStatus={view !== "live"} empty={view === "live" ? "Nothing has been published for you yet." : "Nothing here."} />
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/hub", { view: view === "live" ? "" : view, type, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
