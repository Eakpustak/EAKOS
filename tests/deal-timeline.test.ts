import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildDealTimeline, visibleSources, DEFAULT_LIMIT, MAX_LIMIT,
  type DealTimelineInput, type HandoverRow, type TimelineEntry,
} from "../lib/deal-timeline";
import { LEAD_SOURCES, SALES_SLUG, handoverSentNote, handoverTimelineNote, isSource } from "../lib/leads";
import { invoiceLeadNote, quotationLeadNote } from "../lib/deal-links";
import { projectStartedNote } from "../lib/projects";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

// ---- people -------------------------------------------------------------------------------------------------------------------
const m = (departmentId: string, slug: string, type = "MEMBER") => ({ departmentId, type, department: { slug } });
const sales = (type = "MEMBER") => m("d-sales", SALES_SLUG, type);
const tech = (type = "MEMBER") => m("d-tech", "technology", type);
const fin = (type = "HEAD") => m("d-fin", "finance-and-administration", type);

const owner = { id: "owner", memberships: [sales()] };
const salesHead = { id: "head", memberships: [sales("HEAD")] };
const otherSales = { id: "other", memberships: [sales()] };
const receiver = { id: "recv", memberships: [tech()] };
const techHead = { id: "thead", memberships: [tech("HEAD")] };
const techPeer = { id: "peer", memberships: [tech()] };
const projectMember = { id: "pm", memberships: [tech()] };
const financeHead = { id: "fin", memberships: [fin()] };
const admin = { id: "adm", memberships: [] };

// ---- one deal with every kind of event -------------------------------------------------------------------------------------------
const t = (n: number) => new Date(Date.UTC(2026, 10, 1, 10, n));
const who = (displayName: string) => ({ displayName });

const lead = { id: "L1", ownerId: "owner", createdById: "owner", stage: "DELIVERY" };

function handover(over: Partial<HandoverRow> = {}): HandoverRow {
  return {
    id: "H1", title: "Build the portal", senderId: "owner", receiverId: "recv", fromDepartmentId: "d-sales", toDepartmentId: "d-tech",
    receiver: who("Rita Receiver"), toDepartment: { name: "Technology" },
    events: [
      { id: "he1", type: "created", detail: {}, createdAt: t(10), actor: who("Olive Owner") },
      { id: "he2", type: "accepted", detail: { text: "On it" }, createdAt: t(20), actor: who("Rita Receiver") },
      { id: "he3", type: "project_created", detail: {}, createdAt: t(21), actor: who("Rita Receiver") },
    ],
    project: {
      id: "P1", name: "Portal", ownerId: "recv", createdById: "recv", departmentId: "d-tech", status: "ACTIVE", owner: who("Rita Receiver"),
      members: [{ userId: "pm" }],
      events: [
        { id: "pe1", type: "created", fromStatus: null, toStatus: "PLANNING", note: null, createdAt: t(21), actor: who("Rita Receiver") },
        { id: "pe2", type: "status", fromStatus: "PLANNING", toStatus: "ACTIVE", note: null, createdAt: t(30), actor: who("Rita Receiver") },
      ],
    },
    ...over,
  };
}

function interactions() {
  return [
    { id: "i1", type: "CALL", summary: "Called the client", occurredAt: t(1), actor: who("Olive Owner") },
    { id: "i2", type: "STAGE", summary: "Moved to Qualified", occurredAt: t(2), actor: who("Olive Owner") },
    // mirrors written by the actions:
    { id: "i3", type: "NOTE", summary: quotationLeadNote("QUO-2026-0001", "Olive Owner", true), occurredAt: t(5), actor: who("Olive Owner") },
    { id: "i4", type: "NOTE", summary: handoverSentNote("Build the portal", "Rita Receiver", "Technology"), occurredAt: t(10), actor: who("Olive Owner") },
    { id: "i5", type: "NOTE", summary: handoverTimelineNote("accepted", "Build the portal", "Rita Receiver", "On it")!, occurredAt: t(20), actor: who("Rita Receiver") },
    { id: "i6", type: "NOTE", summary: projectStartedNote("Portal", "Rita Receiver"), occurredAt: t(21), actor: who("Rita Receiver") },
    { id: "i7", type: "NOTE", summary: invoiceLeadNote("INV-2026-0001", "Fiona Finance", "QUO-2026-0001"), occurredAt: t(40), actor: who("Fiona Finance") },
    { id: "i8", type: "NOTE", summary: "Client prefers email", occurredAt: t(3), actor: who("Olive Owner") },
  ];
}

const quotations = [{
  id: "Q1", number: "QUO-2026-0001",
  events: [
    { id: "qe1", action: "create", comment: null, createdAt: t(5), actor: who("Olive Owner") },
    { id: "qe2", action: "accept", comment: "Signed", createdAt: t(8), actor: who("Fiona Finance") },
  ],
}];
const invoices = [{
  id: "V1", number: "INV-2026-0001", currency: "INR", quotation: { number: "QUO-2026-0001" },
  events: [
    { id: "ie1", action: "create", amountMinor: null, comment: null, createdAt: t(40), actor: who("Fiona Finance") },
    { id: "ie2", action: "pay", amountMinor: 150000, comment: "UTR 123", createdAt: t(50), actor: who("Fiona Finance") },
  ],
}];

function input(viewer: DealTimelineInput["viewer"], viewerCanReadFinance = false, over: Partial<DealTimelineInput> = {}): DealTimelineInput {
  return { viewer, viewerCanReadFinance, lead, interactions: interactions(), handovers: [handover()], quotations, invoices, ...over };
}
const keys = (es: TimelineEntry[]) => es.map((e) => e.key);
const sources = (es: TimelineEntry[]) => new Set(es.map((e) => e.source));

// ---- who sees what ---------------------------------------------------------------------------------------------------------------

test("the deal owner (who sent the handover) sees lead history, handover and quotation events, but not the Technology project or invoices", () => {
  const es = buildDealTimeline(input(owner));
  assert.deepEqual([...sources(es)].sort(), ["handover", "lead", "quotation"]);
  assert.ok(!keys(es).some((k) => k.startsWith("invoice:") || k.startsWith("project:")));
});

test("the Sales head sees the same as the owner", () => {
  assert.deepEqual(keys(buildDealTimeline(input(salesHead))), keys(buildDealTimeline(input(owner))));
});

test("a Technology receiver sees the handover and the project but not Sales' notes, quotations or invoices", () => {
  const es = buildDealTimeline(input(receiver));
  assert.deepEqual([...sources(es)].sort(), ["handover", "project"]);
  assert.ok(es.every((e) => e.detail !== "Called the client" && e.detail !== "Client prefers email"));
});

test("the Technology head sees the handover and the project of their department", () => {
  assert.deepEqual([...sources(buildDealTimeline(input(techHead)))].sort(), ["handover", "project"]);
});

test("a project member who is not on the handover sees the project events only", () => {
  const es = buildDealTimeline(input(projectMember));
  assert.deepEqual([...sources(es)], ["project"]);
});

test("a Technology colleague with no role on the handover or project sees nothing", () => {
  assert.deepEqual(buildDealTimeline(input(techPeer)), []);
  assert.deepEqual(visibleSources(input(techPeer)), []);
});

test("another Sales member (not owner, creator or head) and the Administrator see nothing", () => {
  assert.deepEqual(buildDealTimeline(input(otherSales)), []);
  assert.deepEqual(buildDealTimeline(input(admin)), []);
});

test("a finance reader sees quotation and invoice events only, no lead notes, handovers or projects", () => {
  const es = buildDealTimeline(input(financeHead, true));
  assert.deepEqual([...sources(es)].sort(), ["invoice", "quotation"]);
});

test("finance access comes from the flag the caller passes, not from a department name", () => {
  const sneaky = { id: "x", memberships: [m("d-x", "finance-and-administration", "MEMBER")] };
  assert.deepEqual(buildDealTimeline(input(sneaky, false)), []);
});

test("a former Sales owner loses the lead history at once", () => {
  const former = { id: "owner", memberships: [] };
  assert.ok(!sources(buildDealTimeline(input(former))).has("lead"));
});

test("project events follow the project's own access rule, not the handover's", () => {
  // Sender of the handover who is NOT on the project: sees handover events, not project events.
  const noProjectAccess = handover({ project: { ...handover().project!, ownerId: "zz", createdById: "zz", members: [], departmentId: "d-other" } });
  const es2 = buildDealTimeline(input(owner, false, { handovers: [noProjectAccess] }));
  assert.ok(sources(es2).has("handover"));
  assert.ok(!sources(es2).has("project"));
});

test("visibleSources agrees with what the builder returns for each kind of person", () => {
  for (const [viewer, fin] of [[owner, false], [receiver, false], [projectMember, false], [financeHead, true], [techPeer, false]] as const) {
    const built = [...sources(buildDealTimeline(input(viewer, fin)))].sort();
    assert.deepEqual(visibleSources(input(viewer, fin)).filter((s) => built.includes(s)).sort(), built);
  }
});

// ---- no dead links ------------------------------------------------------------------------------------------------------------------

test("every link points at a record the viewer was allowed to read; lead lines have none", () => {
  for (const e of buildDealTimeline(input(owner))) {
    if (e.source === "lead") assert.equal(e.href, null);
    else assert.match(e.href!, /^\/(handovers|projects|quotations|sales-invoices)\/[A-Za-z0-9]+$/);
  }
  const fe = buildDealTimeline(input(financeHead, true));
  assert.ok(fe.filter((e) => e.source === "invoice").every((e) => e.href === "/sales-invoices/V1"));
});

// ---- mirrored notes -----------------------------------------------------------------------------------------------------------------

test("a note that copies an event the viewer can see is shown once, as the source event", () => {
  const es = buildDealTimeline(input(owner));
  const details = es.map((e) => e.detail);
  assert.ok(!details.some((d) => d?.startsWith("Delivery handover")));
  assert.ok(!details.some((d) => d?.startsWith("Quotation QUO-2026-0001 created by")));
  assert.equal(es.filter((e) => e.title === "Delivery handover accepted").length, 1);
  // The owner cannot open the Technology project, so the lead's own "project started" line is kept for them.
  assert.ok(details.some((d) => d?.startsWith("Delivery project")));
});

test("someone who is both the deal owner and on the project sees the project once, not also as a lead note", () => {
  const both = { id: "owner", memberships: [sales(), tech("HEAD")] };
  const es = buildDealTimeline(input(both));
  assert.ok(sources(es).has("project"));
  assert.ok(!es.some((e) => e.detail?.startsWith("Delivery project")));
});

test("hand-written notes and stage lines are never treated as mirrors", () => {
  const es = buildDealTimeline(input(owner));
  assert.ok(es.some((e) => e.detail === "Client prefers email"));
  assert.ok(es.some((e) => e.detail === "Moved to Qualified" && e.kind === "stage"));
  assert.ok(es.some((e) => e.detail === "Called the client" && e.kind === "call"));
});

test("when the viewer cannot see the source, the lead's copy of the line is kept (Sales learns the outcome that way)", () => {
  // The lead owner did not send this handover (the Sales head did), so the owner cannot open it.
  const sentByHead = handover({ senderId: "head" });
  const es = buildDealTimeline(input(owner, false, { handovers: [sentByHead] }));
  assert.ok(!sources(es).has("handover"));
  assert.ok(es.some((e) => e.source === "lead" && e.detail?.startsWith("Delivery handover") && e.detail.includes("accepted")));
});

test("an invoice mirror is dropped only for someone who can read invoices", () => {
  const withFinance = buildDealTimeline(input(financeHead, true, { viewer: { id: "owner", memberships: [sales(), fin()] } }));
  assert.ok(!withFinance.some((e) => e.source === "lead" && e.detail?.startsWith("Invoice INV-")));
  const ownerOnly = buildDealTimeline(input(owner));
  assert.ok(ownerOnly.some((e) => e.source === "lead" && e.detail?.startsWith("Invoice INV-")), "owner cannot see invoices, so keeps the note");
});

// ---- order, stability and limits --------------------------------------------------------------------------------------------------

test("newest first, and the order is the same on every call", () => {
  const a = buildDealTimeline(input(financeHead, true, { viewer: { id: "owner", memberships: [sales(), fin()] } }));
  const b = buildDealTimeline(input(financeHead, true, { viewer: { id: "owner", memberships: [sales(), fin()] } }));
  assert.deepEqual(keys(a), keys(b));
  for (let i = 1; i < a.length; i++) assert.ok(a[i - 1].at.getTime() >= a[i].at.getTime());
});

test("events with the same time keep a fixed order (by key, descending)", () => {
  const same = t(1);
  const es = buildDealTimeline(input(owner, false, {
    handovers: [], quotations: [], invoices: [],
    interactions: [
      { id: "a", type: "NOTE", summary: "one", occurredAt: same, actor: null },
      { id: "c", type: "NOTE", summary: "three", occurredAt: same, actor: null },
      { id: "b", type: "NOTE", summary: "two", occurredAt: same, actor: null },
    ],
  }));
  assert.deepEqual(keys(es), ["lead:c", "lead:b", "lead:a"]);
});

test("the result is capped; a bad or huge limit falls back or is clamped", () => {
  const many = Array.from({ length: 400 }, (_, i) => ({ id: `n${i}`, type: "NOTE", summary: `n${i}`, occurredAt: t(i % 59), actor: null }));
  const base = input(owner, false, { handovers: [], quotations: [], invoices: [], interactions: many });
  assert.equal(buildDealTimeline(base, 5).length, 5);
  assert.equal(buildDealTimeline(base).length, DEFAULT_LIMIT);
  assert.equal(buildDealTimeline(base, 100000).length, MAX_LIMIT);
  for (const bad of [0, -3, 2.5, NaN]) assert.equal(buildDealTimeline(base, bad).length, DEFAULT_LIMIT);
});

// ---- wording ------------------------------------------------------------------------------------------------------------------------

test("titles come from fixed wording; an unknown or prototype-named action is shown as itself", () => {
  const es = buildDealTimeline(input(owner, false, {
    interactions: [], handovers: [],
    quotations: [{ id: "Q9", number: "QUO-9", events: [
      { id: "x1", action: "toString", comment: null, createdAt: t(1), actor: null },
      { id: "x2", action: "send", comment: null, createdAt: t(2), actor: null },
    ] }],
  }));
  assert.ok(es.some((e) => e.title === "Quotation QUO-9 toString"));
  assert.ok(es.some((e) => e.title === "Quotation QUO-9 sent to the client"));
  const hv = buildDealTimeline(input(owner, false, {
    interactions: [], quotations: [],
    handovers: [handover({ project: null, events: [{ id: "z", type: "constructor", detail: null, createdAt: t(1), actor: null }] })],
  }));
  assert.equal(hv[0].title, "constructor");
});

test("a payment shows its amount and currency; other invoice events show none", () => {
  const es = buildDealTimeline(input(financeHead, true));
  assert.ok(es.some((e) => e.title === "Invoice INV-2026-0001 payment recorded (INR 1,500.00)"));
  assert.ok(es.some((e) => e.title === "Invoice INV-2026-0001 drafted"));
  assert.ok(!es.some((e) => e.title.includes("drafted") && /\d,\d{3}/.test(e.title)));
});

test("an event with no person shows no actor; reason text is whitespace-collapsed and clipped", () => {
  const long = "x ".repeat(600);
  const es = buildDealTimeline(input(owner, false, {
    interactions: [{ id: "i", type: "NOTE", summary: `  a\n\n  b   ${long}`, occurredAt: t(1), actor: null }],
    handovers: [], quotations: [], invoices: [],
  }));
  assert.equal(es[0].actor, null);
  assert.ok(es[0].detail!.startsWith("a b x x"));
  assert.ok(es[0].detail!.length <= 500 && es[0].detail!.endsWith("…"));
  assert.doesNotMatch(es[0].detail!, /\n/);
});

test("handover reasons are shown to the people who can open the handover", () => {
  const es = buildDealTimeline(input(receiver));
  assert.ok(es.some((e) => e.title === "Delivery handover accepted" && e.detail === "On it"));
});

// ---- the module's own contract -----------------------------------------------------------------------------------------------------

test("the pure module imports no database, session, framework or clock", () => {
  const s = src("lib/deal-timeline.ts");
  assert.doesNotMatch(s, /from ["']\.\/db["']|@prisma\/client|next\/|next-auth|requireUser|new Date\(\)|Date\.now/);
  assert.doesNotMatch(s, /permissions/, "finance access is passed in, so this file does not import the catalogue");
});

test("the server wrapper reads only, asks the catalogue for finance access, filters through the builder, and gives [] for a missing deal", () => {
  const s = src("lib/deal-timeline-server.ts");
  assert.match(s, /can\(viewer, "finance\.records\.read"\)/);
  assert.match(s, /buildDealTimeline\(/);
  assert.match(s, /if \(!lead\) return \[\];/);
  assert.doesNotMatch(s, /\.(create|update|updateMany|delete|deleteMany|upsert|\$transaction)\(/);
  assert.doesNotMatch(s, /redirect\(/);
});

test("every event table the reader uses already has an index on (parent, time)", () => {
  const schema = src("prisma/schema.prisma");
  for (const [model, idx] of [
    ["LeadInteraction", "leadId, occurredAt"], ["HandoverEvent", "handoverId, createdAt"], ["ProjectEvent", "projectId, createdAt"],
    ["QuotationEvent", "quotationId, createdAt"], ["SalesInvoiceEvent", "invoiceId, createdAt"],
  ]) {
    const block = schema.slice(schema.indexOf(`model ${model} {`));
    assert.ok(block.slice(0, block.indexOf("\n}")).includes(`@@index([${idx}])`), model);
  }
});

// ---- regression found while building this slice ------------------------------------------------------------------------------------------

test("lib/leads.ts imports what it uses: isSource works at runtime (it threw a ReferenceError after slice 1.3)", () => {
  for (const s of LEAD_SOURCES) assert.equal(isSource(s), true, s);
  assert.equal(isSource("Telepathy"), false);
  assert.equal(isSource("constructor"), false);
});
