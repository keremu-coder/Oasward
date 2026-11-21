import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { createItem, decideAdjustment, decideIssue, issue, overview, receiveDelivery, recordCount, requestIssue, tagProject, valueDelivery, sayWhy } from "./stock.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const I = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; accepted?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(create_stock_item|stock_receipt|request_stock|decide_stock|issue_stock|record_stock|decide_count)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.stock_items i")) return { rows: [{ id: I, name: "Diesel generators", unit: "pieces", balance: "4" }] };
      if (text.includes("from core.stock_issues s")) return { rows: [{ id: D, quantity: 2, purpose: "site power", state: "REQUESTED", requested_by: ME, approved_by: null, name: "Diesel generators", display_name: "Chidi" }] };
      if (text.includes("from core.stock_counts c")) return { rows: [] };
      if (text.includes("from core.inventory_movements m")) return { rows: [{ delivery_id: D, quantity: 4, description: "Two generators" }] };
      if (text.includes("e.subject_type = 'stock_item'")) return { rows: [{ id: D, subject_ref: I, state: "ACCEPTED", submitted_by: ME, display_name: "Amaka" }] };
      if (text.includes("evidence_type in ('physical_measurement','inspection')")) return { rows: opts.accepted === false ? [] : [{ id: D }] };
      return { rows: [{ id: D }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await createItem(company, ME, "x", "pieces")));
  assert.ok("error" in (await createItem(company, ME, "Cement", "")));
  assert.ok("error" in (await receiveDelivery(company, ME, "bad", I)));
  assert.ok("error" in (await requestIssue(company, ME, I, "0", "site power")));
  assert.ok("error" in (await requestIssue(company, ME, I, "2", "no")));
  assert.ok("error" in (await decideIssue(company, ME, D, "approve", "ok")));
  assert.ok("error" in (await decideIssue(company, ME, D, "maybe", "long enough reason")));
  assert.ok("error" in (await issue(company, ME, "nope")));
  assert.ok("error" in (await recordCount(company, ME, I, "-3")));
  assert.ok("error" in (await decideAdjustment(company, ME, D, "approve", "too short")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await createItem(company, ME, "Cement", "bags"), { ok: true, id: D });
  await receiveDelivery(company, ME, D, I);
  await requestIssue(company, ME, I, "2", "site power");
  await decideIssue(company, ME, D, "approve", "needed on site");
  await issue(company, ME, D);
  await decideAdjustment(company, ME, D, "approve", "two units were damaged");
  for (const name of ["create_stock_item", "stock_receipt_from_delivery", "request_stock_issue", "decide_stock_issue", "issue_stock", "decide_count_adjustment"]) {
    assert.ok(log.some((line) => line.startsWith("core." + name) && line.includes(ME)), name);
  }
});

test("a count needs accepted evidence from someone else", async () => {
  useCorePool(fake([], { accepted: false }));
  const none = await recordCount(company, ME, I, "4");
  assert.ok("error" in none && /physical evidence/.test(none.error));
  const log: string[] = [];
  useCorePool(fake(log));
  assert.equal("error" in (await recordCount(company, ME, I, "4")), false);
  assert.ok(log.some((line) => line.startsWith("core.record_stock_count")));
});

test("the overview shows balances and what can be put on the shelf record", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.items[0].balance, 4);
  assert.equal(o.issues[0].mine, true);
  assert.equal(o.receivable[0].quantity, 4);
  assert.equal(o.docs[I][0].state, "ACCEPTED");
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "insufficient_stock: only 1 in stock" }));
  const out = await issue(company, ME, D);
  assert.ok("error" in out && out.error === "There is not enough in stock for that.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});

test("naming a project checks input, then calls the function with the person's identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await tagProject(company, ME, "x", ME)));
  assert.ok("error" in (await tagProject(company, ME, ME, "x")));
  assert.equal(log.length, 0);
  assert.ok("ok" in (await tagProject(company, ME, ME, ME)));
  assert.ok(log.some((x) => x.startsWith("core.tag_issue_project") && x.includes(ME)));
});

test("valuing a delivery checks input, then calls the function with the person's identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await valueDelivery(company, ME, "x")));
  assert.equal(log.length, 0);
  assert.ok("ok" in (await valueDelivery(company, ME, I)));
  assert.ok(log.some((x) => x.startsWith("core.value_receipt") && x.includes(ME)));
});
