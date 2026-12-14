import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { createBudget, decideRequest, overview, parseNaira, recordQuote, sayWhy, submitRequest } from "./purchasing.server";
import type { Vault } from "./evidence.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";
const S = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], failWith?: string): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (failWith && /record_quotation|decide_requisition|submit_requisition/.test(text)) throw new Error(failWith);
      if (text.includes("from core.budgets order")) return { rows: [{ id: T, name: "Ops", amount_minor: "1000000000", committed_minor: "0", currency: "NGN", period_start: "2026-11-01", period_end: "2027-01-31" }] };
      if (text.includes("from core.requisitions r")) return { rows: [{ id: R, description: "Two generators", amount_minor: "60000000", currency: "NGN", state: "APPROVED", requested_by: ME, decision_reason: "needed", display_name: "Emeka", budget: "Ops" }] };
      if (text.includes("from core.quotations q")) return { rows: [{ id: S, requisition_id: R, amount_minor: "58000000", valid_until: "2026-12-30", evidence_id: S, name: "Okoro Supplies" }] };
      if (text.includes("from core.suppliers")) return { rows: [{ id: S, name: "Okoro Supplies" }] };
      if (text.includes("submit_evidence")) return { rows: [{ id: S }] };
      return { rows: [{ id: R }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}
const vault = (): Vault => ({ async write() {}, async read() { return null; } });
const quote = { requisition: R, supplier: S, naira: "580,000", validUntil: "2026-12-30", name: "q.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n") };

test("naira becomes kobo without floating point, and nonsense is refused", () => {
  assert.equal(parseNaira("1,250,000.50"), 125000050);
  assert.equal(parseNaira("₦600,000"), 60000000);
  assert.equal(parseNaira("0.1"), 10);
  assert.equal(parseNaira("19.99"), 1999);
  for (const bad of ["", "0", "-5", "1e9", "12.345", "abc", "1,2,3x", "9999999999999"]) assert.equal(parseNaira(bad), null);
});

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await createBudget(company, ME, { name: "x", naira: "100", from: "2026-11-01", to: "2026-12-01" })));
  assert.ok("error" in (await createBudget(company, ME, { name: "Ops", naira: "100", from: "2026-12-01", to: "2026-11-01" })));
  assert.ok("error" in (await submitRequest(company, ME, { description: "ab", naira: "100", budget: T })));
  assert.ok("error" in (await submitRequest(company, ME, { description: "Two generators", naira: "x", budget: T })));
  assert.ok("error" in (await decideRequest(company, ME, R, "approve", "no")));
  assert.ok("error" in (await decideRequest(company, ME, "bad", "approve", "needed now")));
  assert.ok("error" in (await recordQuote(company, "home", ME, { ...quote, validUntil: "2020-01-01" }, vault(), "2026-11-19")));
  assert.ok("error" in (await recordQuote(company, "home", ME, { ...quote, naira: "free" }, vault(), "2026-11-19")));
  assert.deepEqual(log, []);
});

test("good input goes to the matching function in kobo, with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await createBudget(company, ME, { name: "Operations", naira: "10,000,000", from: "2026-11-01", to: "2027-01-31" }), { ok: true, id: R });
  await submitRequest(company, ME, { description: "Two generators", naira: "600,000", budget: T });
  await decideRequest(company, ME, R, "approve", "needed for depot");
  const budget = log.find((line) => line.startsWith("core.create_budget"))!;
  const request = log.find((line) => line.startsWith("core.submit_requisition"))!;
  assert.ok(budget.includes("1000000000") && budget.includes(ME));
  assert.ok(request.includes("60000000"));
});

test("a quotation uploads the document first, then records the quotation against it", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await recordQuote(company, "home", ME, quote, vault(), "2026-11-19"), { ok: true, id: R });
  const upload = log.findIndex((line) => line.startsWith("core.submit_evidence"));
  const record = log.findIndex((line) => line.startsWith("core.record_quotation"));
  assert.ok(upload >= 0 && record > upload);
  assert.ok(log[record].includes("58000000"));
});

test("a refused document stops the quotation; refusals are plain", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const bad = await recordQuote(company, "home", ME, { ...quote, bytes: Buffer.from("<html>") }, vault(), "2026-11-19");
  assert.ok("error" in bad);
  assert.equal(log.some((line) => line.startsWith("core.record_quotation")), false);
  useCorePool(fake([], "conflict_declaration_required: declare any link to this supplier first"));
  const refused = await recordQuote(company, "home", ME, quote, vault(), "2026-11-19");
  assert.ok("error" in refused && /Suppliers screen/.test(refused.error) && !/conflict_declaration_required/.test(refused.error));
  useCorePool(fake([], "budget_exceeded: only 5 remains"));
  const over = await decideRequest(company, ME, R, "approve", "needed for depot");
  assert.ok("error" in over && /left in the budget/.test(over.error) && !/5 remains/.test(over.error));
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
});

test("the overview joins quotations to requests", async () => {
  useCorePool(fake([]));
  const out = await overview(company, ME);
  assert.equal(out.budgets[0].amountMinor, 1000000000);
  assert.equal(out.requests[0].quotes[0].supplier, "Okoro Supplies");
  assert.equal(out.requests[0].mine, true);
  assert.equal(out.suppliers[0].name, "Okoro Supplies");
});
