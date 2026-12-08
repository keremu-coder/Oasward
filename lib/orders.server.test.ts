import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { authorizeDelivery, createOrder, decideOrder, gateEntry, overview, receive, sayWhy, verifyCount } from "./orders.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";
const S = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; accepted?: boolean; olderDb?: boolean; noPhotoRow?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(create_purchase_order|decide_purchase_order|authorize_delivery|record_gate_entry|verify_quantity|receive_goods)/.test(text)) throw new Error(opts.failWith);
      if (opts.olderDb && text.includes("core.record_gate_entry($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6)")) throw Object.assign(new Error("function does not exist"), { code: "42883" });
      if (text.includes("evidence_type = 'inspection'")) return { rows: opts.noPhotoRow ? [] : [{ "?column?": 1 }] };
      if (text.includes("not exists (select 1 from core.purchase_orders")) return { rows: [{ id: R, description: "Two generators", amount_minor: "60000000" }] };
      if (text.includes("from core.quotations q")) return { rows: [{ id: S, requisition_id: R, supplier_id: S, amount_minor: "58000000", valid_until: "2026-12-30", name: "Okoro Supplies" }] };
      if (text.includes("from core.purchase_orders p")) return { rows: [{ id: R, state: "APPROVED", amount_minor: "58000000", created_by: ME, decision_reason: null, sole_source_reason: null, description: "Two generators", supplier: "Okoro Supplies", display_name: "Chidi" }] };
      if (text.includes("from core.deliveries")) return { rows: [{ id: S, order_id: R, state: "ARRIVED", expected_qty: 10, expected_on: "2026-12-01", gate_vehicle: "PHC-123", verified_qty: null, received_qty: null }] };
      if (text.includes("from core.evidence_objects e join")) return { rows: [{ id: T, subject_ref: S, state: "SUBMITTED", submitted_by: ME, display_name: "Amaka" }] };
      if (text.includes("evidence_type = 'physical_measurement'")) return { rows: opts.accepted === false ? [] : [{ id: T }] };
      return { rows: [{ id: R }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await createOrder(company, ME, { requisition: "x", supplier: S, quotation: null, naira: "100", soleReason: "" })));
  assert.ok("error" in (await createOrder(company, ME, { requisition: R, supplier: S, quotation: "bad", naira: "100", soleReason: "" })));
  assert.ok("error" in (await createOrder(company, ME, { requisition: R, supplier: S, quotation: S, naira: "lots", soleReason: "" })));
  assert.ok("error" in (await decideOrder(company, ME, R, "approve", "no")));
  assert.ok("error" in (await authorizeDelivery(company, ME, { order: R, qty: "1.5", expectedOn: "2026-12-01", carrier: "" }, "2026-11-19")));
  assert.ok("error" in (await authorizeDelivery(company, ME, { order: R, qty: "10", expectedOn: "2020-01-01", carrier: "" }, "2026-11-19")));
  assert.ok("error" in (await gateEntry(company, ME, S, "x", T)));
  assert.ok("error" in (await gateEntry(company, ME, S, "PHC-123-AA")), "no photo, no arrival");
  assert.ok("error" in (await gateEntry(company, ME, S, "PHC-123-AA", "not-an-id")));
  assert.ok("error" in (await verifyCount(company, ME, S, "-1")));
  assert.ok("error" in (await receive(company, ME, S, "ten", "")));
  assert.deepEqual(log, []);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await createOrder(company, ME, { requisition: R, supplier: S, quotation: S, naira: "580,000", soleReason: "only one supplier stocks it locally" }), { ok: true, id: R });
  await authorizeDelivery(company, ME, { order: R, qty: "10", expectedOn: "2026-12-01", carrier: "Haulage" }, "2026-11-19");
  await gateEntry(company, ME, S, "PHC-123-AA", T);
  await receive(company, ME, S, "9", "one carton damaged");
  const order = log.find((line) => line.startsWith("core.create_purchase_order"))!;
  assert.ok(order.includes("58000000") && order.includes(ME));
  assert.ok(log.find((line) => line.startsWith("core.receive_goods"))!.includes('"one carton damaged"'));
});

test("the count is verified only with accepted count evidence", async () => {
  useCorePool(fake([], { accepted: false }));
  const none = await verifyCount(company, ME, S, "10");
  assert.ok("error" in none && /accepted evidence/.test(none.error));
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await verifyCount(company, ME, S, "10"), { ok: true });
  assert.ok(log.some((line) => line.startsWith("core.verify_quantity")));
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "senior_approval_required: orders of this size need the owner or a director" }));
  const out = await decideOrder(company, ME, R, "approve", "looks fine to me");
  assert.ok("error" in out && /owner to approve/.test(out.error) && !/senior_approval_required/.test(out.error));
  useCorePool(fake([], { failWith: "quotations_required: 3 valid quotations are needed" }));
  const few = await createOrder(company, ME, { requisition: R, supplier: S, quotation: S, naira: "580000", soleReason: "" });
  assert.ok("error" in few && /Three valid quotations/.test(few.error));
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
});

test("the overview joins quotations, deliveries and count sheets", async () => {
  useCorePool(fake([]));
  const out = await overview(company, ME);
  assert.equal(out.ready[0].quotations[0].supplier, "Okoro Supplies");
  assert.equal(out.orders[0].mine, true);
  assert.equal(out.orders[0].delivery?.state, "ARRIVED");
  assert.equal(out.orders[0].delivery?.docs[0].by, "Amaka");
  assert.equal(out.orders[0].delivery?.verifiedQty, null);
});

test("a partial delivery states the load and the whole order; a load cannot be bigger than the order", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await authorizeDelivery(company, ME, { order: R, qty: "6", orderQty: "4", expectedOn: "2026-12-01", carrier: "" }, "2026-11-19")));
  assert.equal(log.length, 0);
  await authorizeDelivery(company, ME, { order: R, qty: "4", orderQty: "10", expectedOn: "2026-12-01", carrier: "" }, "2026-11-19");
  const line = log.find((l) => l.startsWith("core.authorize_delivery"))!;
  assert.ok(line.includes("4,10") || (line.includes(",4,") && line.includes(",10,")));
  await authorizeDelivery(company, ME, { order: R, qty: "10", expectedOn: "2026-12-01", carrier: "" }, "2026-11-19");
  const whole = log.filter((l) => l.startsWith("core.authorize_delivery"))[1];
  assert.ok(whole.includes(",10,10,"));
});

test("the new refusals are said in plain words", () => {
  assert.match(sayWhy(new Error("delivery_in_progress: x")), /open delivery/);
  assert.match(sayWhy(new Error("delivery_exceeds_order: only 6 units")), /outstanding/);
});

test("while the database is older than migration 057 the app still refuses an arrival without a real photo of this delivery", async () => {
  const log: string[] = [];
  useCorePool(fake(log, { olderDb: true, noPhotoRow: true }));
  const out = await gateEntry(company, ME, S, "PHC-123-AA", T);
  assert.ok("error" in out && /photo/i.test(out.error));
  assert.ok(!log.some((line) => line.includes(":[\"" + T + "\",\"" + ME + "\",\"" + S + "\",\"PHC-123-AA\",\"orders-screen\"]")), "the older five-argument function is never reached");
  const okLog: string[] = [];
  useCorePool(fake(okLog, { olderDb: true }));
  assert.deepEqual(await gateEntry(company, ME, S, "PHC-123-AA", T), { ok: true });
});
