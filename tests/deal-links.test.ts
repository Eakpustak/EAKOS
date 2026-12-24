import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  LEAD_CLIENT, canQuoteLead, checkInvoiceLinks, clientFromLead, effectiveLeadId, invoiceLeadNote, leadClientKey,
  quotationLeadNote, resolveDealClient, soleProjectId, canReadDealQuotation, canEditDealQuotation, type DealLead,
} from "../lib/deal-links";
import { MAX_SUMMARY, SALES_SLUG } from "../lib/leads";

const sales = (type = "MEMBER") => ({ departmentId: "d-sales", type, department: { slug: SALES_SLUG } });
const fin = (type = "HEAD") => ({ departmentId: "d-fin", type, department: { slug: "finance-and-administration" } });
const owner = { id: "o", memberships: [sales()] };
const head = { id: "h", memberships: [sales("HEAD")] };
const otherSales = { id: "x", memberships: [sales()] };
const financeHead = { id: "f", memberships: [fin()] };
const exSales = { id: "o", memberships: [] };
const lead = (stage: string, over: Partial<DealLead> = {}): DealLead => ({
  id: "l1", ownerId: "o", createdById: "c", stage, organizationName: "Acme Books", contactEmail: "a@acme.test", contactPhone: "+91 98765 43210", clientId: null, ...over,
});

// ---- who may quote, and when -----------------------------------------------------------------------------

test("the owner and the Sales head may quote a QUALIFIED or PROPOSAL deal", () => {
  for (const stage of ["QUALIFIED", "PROPOSAL"]) {
    assert.equal(canQuoteLead(owner, lead(stage)).ok, true, stage);
    assert.equal(canQuoteLead(head, lead(stage)).ok, true, stage);
  }
});

test("no other stage may be quoted, including unknown and prototype keys", () => {
  for (const stage of ["NEW", "CONTACTED", "WON", "LOST", "constructor", "toString", ""]) {
    assert.equal(canQuoteLead(owner, lead(stage)).ok, false, stage);
    assert.equal(canQuoteLead(head, lead(stage)).ok, false, stage);
  }
});

test("another Sales member, the Finance head and a former Sales owner may not quote it", () => {
  for (const who of [otherSales, financeHead, exSales]) assert.equal(canQuoteLead(who, lead("QUALIFIED")).ok, false);
});

// ---- which client the quotation uses ---------------------------------------------------------------------

test("a deal that already has a client only accepts that client", () => {
  const l = lead("PROPOSAL", { clientId: "c1" });
  assert.deepEqual(resolveDealClient(l, "c1", null), { ok: true, kind: "existing", clientId: "c1", linkLead: false });
  const other = resolveDealClient(l, "c2", null);
  assert.equal(other.ok, false);
  // the "create from deal" option on a deal that already has a client resolves to the deal's client, never to a second one
  assert.deepEqual(resolveDealClient(l, LEAD_CLIENT, null), { ok: true, kind: "existing", clientId: "c1", linkLead: false });
});

test("choosing an existing client links the deal to it, once", () => {
  assert.deepEqual(resolveDealClient(lead("QUALIFIED"), "c9", null), { ok: true, kind: "existing", clientId: "c9", linkLead: true });
});

test("'create from this deal' reuses an active client with the same name key", () => {
  const r = resolveDealClient(lead("QUALIFIED"), LEAD_CLIENT, { id: "c5", status: "ACTIVE" });
  assert.deepEqual(r, { ok: true, kind: "existing", clientId: "c5", linkLead: true });
});

test("'create from this deal' refuses a deactivated client of the same name instead of creating a duplicate", () => {
  const r = resolveDealClient(lead("QUALIFIED"), LEAD_CLIENT, { id: "c5", status: "INACTIVE" });
  assert.equal(r.ok, false);
});

test("'create from this deal' makes a client from the deal's own company, email and phone only", () => {
  const r = resolveDealClient(lead("QUALIFIED"), LEAD_CLIENT, null);
  assert.equal(r.ok, true);
  if (r.ok && r.kind === "create") {
    assert.deepEqual(
      { name: r.client.name, email: r.client.email, phone: r.client.phone, address: r.client.address, taxId: r.client.taxId },
      { name: "Acme Books", email: "a@acme.test", phone: "+91 98765 43210", address: null, taxId: null },
    );
    assert.equal(r.client.nameKey, leadClientKey("  ACME   books "));
    assert.equal(r.linkLead, true);
  } else assert.fail("expected a create plan");
});

test("a lead that cannot make a valid client says so instead of failing in the database", () => {
  const tooLong = lead("QUALIFIED", { organizationName: "x".repeat(121) });
  assert.equal(clientFromLead(tooLong).ok, false);
  const r = resolveDealClient(tooLong, LEAD_CLIENT, null);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.message, /existing client/);
});

// ---- invoice links ---------------------------------------------------------------------------------------

const inv = (over: Partial<Parameters<typeof checkInvoiceLinks>[0]> = {}) => ({ leadId: null, projectId: null, clientId: "c1", lead: null, project: null, ...over });

test("an invoice with no links stays unlinked", () => {
  assert.deepEqual(checkInvoiceLinks(inv()), { ok: true, leadId: null, projectId: null });
});

test("a named deal must exist and its client must match the invoice client", () => {
  assert.equal(checkInvoiceLinks(inv({ leadId: "l1" })).ok, false);
  assert.deepEqual(checkInvoiceLinks(inv({ leadId: "l1", lead: { id: "l1", clientId: "c1" } })), { ok: true, leadId: "l1", projectId: null });
  assert.equal(checkInvoiceLinks(inv({ leadId: "l1", lead: { id: "l1", clientId: "c2" } })).ok, false);
  // a deal with no client yet does not block the invoice
  assert.equal(checkInvoiceLinks(inv({ leadId: "l1", lead: { id: "l1", clientId: null } })).ok, true);
});

test("a project alone fills in its deal and the deal's client is still enforced", () => {
  const project = { id: "p1", handoverLeadId: "l1" };
  assert.deepEqual(checkInvoiceLinks(inv({ projectId: "p1", project, lead: { id: "l1", clientId: "c1" } })), { ok: true, leadId: "l1", projectId: "p1" });
  assert.equal(checkInvoiceLinks(inv({ projectId: "p1", project, lead: { id: "l1", clientId: "c2" } })).ok, false);
  // the lead row was not supplied for the derived deal: refuse rather than skip the client check
  assert.equal(checkInvoiceLinks(inv({ projectId: "p1", project, lead: null })).ok, false);
});

test("a project that came from another deal, or from none, cannot be paired with a different deal", () => {
  assert.equal(checkInvoiceLinks(inv({ leadId: "l1", projectId: "p1", lead: { id: "l1", clientId: "c1" }, project: { id: "p1", handoverLeadId: "l2" } })).ok, false);
  assert.equal(checkInvoiceLinks(inv({ leadId: "l1", projectId: "p1", lead: { id: "l1", clientId: "c1" }, project: { id: "p1", handoverLeadId: null } })).ok, false);
  // a project with no deal at all may still be linked on its own
  assert.deepEqual(checkInvoiceLinks(inv({ projectId: "p1", project: { id: "p1", handoverLeadId: null } })), { ok: true, leadId: null, projectId: "p1" });
  assert.equal(checkInvoiceLinks(inv({ projectId: "p1" })).ok, false);
});

test("effectiveLeadId prefers the named deal and falls back to the project's", () => {
  assert.equal(effectiveLeadId("l1", { handoverLeadId: "l2" }), "l1");
  assert.equal(effectiveLeadId(null, { handoverLeadId: "l2" }), "l2");
  assert.equal(effectiveLeadId(null, null), null);
});

test("soleProjectId only answers when there is exactly one project", () => {
  assert.equal(soleProjectId([]), null);
  assert.equal(soleProjectId(["p1"]), "p1");
  assert.equal(soleProjectId(["p1", "p1"]), "p1");
  assert.equal(soleProjectId(["p1", "p2"]), null);
});

test("timeline notes are one line and bounded", () => {
  assert.match(quotationLeadNote("QUO-2026-0001", "Asha", true), /client record was created/);
  assert.doesNotMatch(quotationLeadNote("QUO-2026-0001", "Asha", false), /client record/);
  assert.match(invoiceLeadNote("INV-2026-0001", "Ravi", "QUO-2026-0001"), /from quotation QUO-2026-0001/);
  assert.ok(quotationLeadNote("Q", "x".repeat(5000), false).length <= MAX_SUMMARY);
});

// ---- wiring (source guards: the server actions are the only place these rules take effect) ----------------

const src = (p: string) => readFileSync(p, "utf8");

test("saveQuotation re-checks the deal on the server, only for a NEW quotation, and guards the stage inside the transaction", () => {
  const s = src("app/quotations/actions.ts");
  assert.match(s, /!editing && form\.leadId/);
  assert.match(s, /canQuoteLead\(user, lead\)/);
  assert.match(s, /resolveDealClient\(/);
  assert.match(s, /decideTransition\("quote_created"/, "the workflow decides what quoting does to the deal");
  assert.match(s, /applyEffects\(tx, qd\.effects/, "and it is applied inside the quotation transaction");
  assert.match(src("lib/workflow.ts"), /guard: d\.id === "quote_created" \|\| d\.id === "quote_accepted" \? \[\.\.\.d\.from\]/, "the stage is guarded on both QUALIFIED and PROPOSAL");
  assert.match(s, /where: \{ id: lead\.id, clientId: null \}/, "the client is set once");
  assert.match(s, /leadId: lead\?\.id \?\? null/);
});

test("conversion keeps the deal and links the only project", () => {
  const s = src("app/quotations/actions.ts");
  assert.match(s, /leadId: cur\.leadId, projectId/);
  assert.match(s, /soleProjectId\(/);
});

test("saveInvoice checks links on create only and stores what the check returned, not the posted ids", () => {
  const s = src("app/sales-invoices/actions.ts");
  assert.match(s, /!editing && \(form\.leadId \|\| form\.projectId\)/);
  assert.match(s, /checkInvoiceLinks\(/);
  assert.match(s, /clientToken: token, leadId, projectId/);
});

test("the deal page offers the quotation link only to someone who can actually use it", () => {
  const s = src("app/deals/[id]/page.tsx");
  assert.match(s, /const quotable = deal\.access\.lead && canQuoteLead\(user, lead\)\.ok;/, "the same rule as the form and the save: the deal's owner or the Sales head, at the right stage");
});

test("the quotation and invoice pages never read more of the deal than they need", () => {
  const inv = src("app/sales-invoices/new/page.tsx");
  assert.match(inv, /select: \{ clientId: true \}/, "the Finance head only learns the deal's client id");
  const q = src("app/quotations/new/page.tsx");
  assert.match(q, /canQuoteLead\(user, lead\)/);
});

test("schema and migration agree: five nullable columns, SET NULL, indexed, nothing dropped", () => {
  const schema = src("prisma/schema.prisma");
  const mig = src("prisma/migrations/20261220000000_v3_deal_links/migration.sql");
  const model = (n: string) => schema.slice(schema.indexOf(`model ${n} {`), schema.indexOf("\n}\n", schema.indexOf(`model ${n} {`)));
  assert.match(model("Lead"), /clientId\s+String\?/);
  assert.match(model("Quotation"), /leadId\s+String\?/);
  assert.match(model("SalesInvoice"), /leadId\s+String\?/);
  assert.match(model("SalesInvoice"), /projectId\s+String\?/);
  for (const [m, f] of [["Lead", "clientId"], ["Quotation", "leadId"], ["SalesInvoice", "leadId"], ["SalesInvoice", "projectId"]]) {
    assert.match(mig, new RegExp(`ALTER TABLE "${m}" ADD COLUMN "${f}" TEXT;`), `${m}.${f} column`);
    assert.match(mig, new RegExp(`CREATE INDEX "${m}_${f}_idx"`), `${m}.${f} index`);
    assert.match(mig, new RegExp(`"${m}_${f}_fkey"[^;]*ON DELETE SET NULL`), `${m}.${f} fk`);
  }
  assert.doesNotMatch(mig, /DROP |DELETE FROM|NOT NULL/i);
  // later than every V2 migration: the only migrations after it are the later V3 slices
  const all = readdirSync("prisma/migrations").filter((d) => !d.endsWith(".toml")).sort();
  assert.deepEqual(all.slice(all.indexOf("20261220000000_v3_deal_links") + 1), ["20261221000000_lead_stage_values", "20261221000001_lead_lifecycle", "20261222000000_escalations", "20261223000000_enquiry_intake", "20261224000000_meetings", "20261225000000_salary", "20261226000000_presence", "20261227000000_google_connection", "20261228000000_meeting_owner_google_signin", "20261229000000_leave_changes", "20261230000000_leave_balances", "20261231000000_login_security", "20270101000000_gst", "20270101000001_invoice_reminders", "20270102000000_attachments", "20270103000000_work_tools", "20270104000000_people_tools", "20270105000000_task_acknowledge", "20270106000000_session_revocation", "20270107000000_notification_delivery", "20270108000000_discord_link", "20270109000000_discord_dm", "20270110000000_discord_interactions", "20270111000000_task_status_in_review", "20270112000000_task_review", "20270113000000_content_acknowledgement", "20270114000000_decision_register", "20270115000000_project_delivery", "20270116000000_feasibility_checks", "20270117000000_lead_stages_added", "20270117000001_lead_forecast", "20270118000000_approval_requests", "20270119000000_task_structure", "20270120000000_work_updates", "20270121000000_task_start_date", "20270122000000_task_helpers", "20270123000000_company_access"]);
});

// ---- the deal's owner makes the quotation; Finance keeps the rest ----------------------------------------

test("the owner and the Sales head can read a quotation made for their deal; nobody else in Sales, Finance included, gets that route", () => {
  const l = lead("PROPOSAL");
  assert.equal(canReadDealQuotation(owner, l), true);
  assert.equal(canReadDealQuotation(head, l), true);
  for (const who of [otherSales, financeHead, exSales]) assert.equal(canReadDealQuotation(who, l), false);
  assert.equal(canReadDealQuotation(owner, null), false, "a quotation with no deal stays Finance-only");
});

test("the owner can edit a DRAFT for an open deal only", () => {
  assert.equal(canEditDealQuotation(owner, { status: "DRAFT" }, lead("QUALIFIED")), true);
  assert.equal(canEditDealQuotation(head, { status: "DRAFT" }, lead("PROPOSAL")), true);
  for (const status of ["SENT", "ACCEPTED", "REJECTED", "CONVERTED"]) assert.equal(canEditDealQuotation(owner, { status }, lead("PROPOSAL")), false, status);
  for (const stage of ["WON", "LOST"]) assert.equal(canEditDealQuotation(owner, { status: "DRAFT" }, lead(stage)), false, stage);
  assert.equal(canEditDealQuotation(owner, { status: "DRAFT" }, null), false);
  assert.equal(canEditDealQuotation(otherSales, { status: "DRAFT" }, lead("QUALIFIED")), false);
});

test("a Sales owner is never given send, accept, reject or convert", async () => {
  const { availableQuoteActions } = await import("../lib/quotations");
  const salesOwner = { id: "o", systemRole: "MEMBER", memberships: [sales()] };
  for (const status of ["DRAFT", "SENT", "ACCEPTED"]) assert.deepEqual(availableQuoteActions(salesOwner as never, { status, validUntilISO: "2099-01-01" }, "2026-01-01"), [], status);
});

test("the button, the form and the save use the deal's rule, and the quotation pages open to the deal's owner", () => {
  const lead = readFileSync("app/leads/[id]/page.tsx", "utf8");
  assert.ok(!/finance\.records\.manage/.test(lead.replace(/\/\/.*$/gm, "")), "the lead page must not require the Finance permission");
  assert.ok(readFileSync("app/quotations/new/page.tsx", "utf8").includes("!isFinance && !leadId"));
  const act = readFileSync("app/quotations/actions.ts", "utf8");
  assert.ok(act.includes("canEditDealQuotation(user, row, own)") && act.includes("canQuoteLead(user, lead)"));
  for (const f of ["app/quotations/[id]/page.tsx", "app/quotations/[id]/print/page.tsx", "app/api/quotations/[id]/pdf/route.ts"]) assert.ok(readFileSync(f, "utf8").includes("canReadDealQuotation"), f);
});
