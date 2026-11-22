import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { deliverTrip, loadTrip, overview, planStockTrip, planTrip, sayWhy, startTrip } from "./logistics.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const A = "33333333-3333-4333-8333-333333333333";
const R = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(plan_trip|plan_stock_trip|load_trip|start_trip|deliver_trip)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.stock_issues s join core.stock_items i")) return { rows: [{ id: R, quantity: 40, issued_by: ME, name: "Steel plate", code: "FS-01" }] };
      if (text.includes("from core.trips t join")) return { rows: [{ id: R, origin: "Port Harcourt", destination: "Aba", cargo: "Cement", planned_qty: 100, state: "LOADED", driver: ME, loaded_qty: 100, seal: "SL-1", started_at: null, received_qty: null, seal_intact: null, discrepancy_reason: null, tag: "TRK-001", planner: "Chidi", driver_name: "Tunde", loader: "Amaka", receiver: null }] };
      if (text.includes("from core.assets a join")) return { rows: [{ id: A, tag: "TRK-002", description: "Truck", display_name: "Tunde" }] };
      if (text.includes("core.trip_flags")) return { rows: [{ kind: "overdue", trip_id: R, detail: "on the road since" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await planTrip(company, ME, { asset: "x", origin: "PH", destination: "Aba", cargo: "Cement", qty: "10" })));
  assert.ok("error" in (await planTrip(company, ME, { asset: A, origin: "P", destination: "Aba", cargo: "Cement", qty: "10" })));
  assert.ok("error" in (await planTrip(company, ME, { asset: A, origin: "PH", destination: "Aba", cargo: "Cement", qty: "0" })));
  assert.ok("error" in (await loadTrip(company, ME, R, "10", "ab")));
  assert.ok("error" in (await startTrip(company, ME, R, "")));
  assert.ok("error" in (await deliverTrip(company, ME, R, "-1", true, "")));
  assert.ok("error" in (await deliverTrip(company, ME, R, "5", "maybe", "")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await planTrip(company, ME, { asset: A, origin: "Port Harcourt", destination: "Aba", cargo: "Cement bags", qty: "100" }), { ok: true });
  await loadTrip(company, ME, R, "100", "SL-1001");
  await startTrip(company, ME, R, "SL-1001");
  await deliverTrip(company, ME, R, "90", false, "ten bags fell off the truck");
  for (const name of ["plan_trip", "load_trip", "start_trip", "deliver_trip"]) assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  assert.ok(log.find((x) => x.startsWith("core.deliver_trip"))!.includes("ten bags fell off the truck"));
});

test("the overview shows trips and free vehicles, and flags only for watchers", async () => {
  useCorePool(fake([]));
  const watcher = await overview(company, ME, true);
  assert.equal(watcher.trips[0].iAmDriver, true);
  assert.equal(watcher.vehicles[0].tag, "TRK-002");
  assert.equal(watcher.flags[0].kind, "overdue");
  const log: string[] = [];
  useCorePool(fake(log));
  assert.equal((await overview(company, ME, false)).flags.length, 0);
  assert.equal(log.some((x) => x.includes("trip_flags")), false);
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "seal_mismatch: the seal number you wrote is not the one on the load" }));
  const out = await startTrip(company, ME, R, "SL-9");
  assert.ok("error" in out && out.error === "The seal number you wrote is not the one on the load.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});

test("a trip for handed-out stock goes to its own database function, with checked input", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await planStockTrip(company, ME, { asset: "x", origin: "Yard", destination: "Jetty", issue: R })));
  assert.ok("error" in (await planStockTrip(company, ME, { asset: A, origin: "Yard", destination: "Jetty", issue: "x" })));
  assert.ok("error" in (await planStockTrip(company, ME, { asset: A, origin: "Y", destination: "Jetty", issue: R })));
  assert.equal(log.length, 0);
  assert.deepEqual(await planStockTrip(company, ME, { asset: A, origin: "Yard", destination: "Jetty", issue: R }), { ok: true });
  assert.ok(log.some((x) => x.startsWith("core.plan_stock_trip") && x.includes(ME) && x.includes(R)));
  const o = await overview(company, ME, false);
  assert.equal(o.stock[0].mine, true);
  assert.equal(o.stock[0].project, "FS-01");
  useCorePool(fake([], { failWith: "load_differs_from_issue: load exactly 40" }));
  const r = await planStockTrip(company, ME, { asset: A, origin: "Yard", destination: "Jetty", issue: R });
  assert.ok("error" in r);
});
