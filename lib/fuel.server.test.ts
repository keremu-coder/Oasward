import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { confirm, overview, parseReading, sayWhy } from "./fuel.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const A = "33333333-3333-4333-8333-333333333333";
const I = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && text.includes("core.log_fuel")) throw new Error(opts.failWith);
      if (text.includes("from core.stock_issues s")) return { rows: [{ id: I, quantity: 100, purpose: "Generator", name: "Diesel", display_name: "Tunde" }] };
      if (text.includes("from core.assets a where a.custodian")) return { rows: [{ id: A, tag: "GEN-001", description: "Generator", last_reading: "120.5" }] };
      if (text.includes("from core.fuel_logs f join")) return { rows: [{ id: I, litres: 100, reading: "130", logged_by: ME, tag: "GEN-001", display_name: "Chidi" }] };
      if (text.includes("core.fuel_flags")) return { rows: [{ kind: "heavy_use", asset_id: A, issue_id: I, litres: 90, detail: "used a lot" }] };
      if (text.includes("select id, tag from core.assets")) return { rows: [{ id: A, tag: "GEN-001" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("readings are plain numbers with at most one decimal", () => {
  assert.equal(parseReading("1,250.5"), 1250.5);
  assert.equal(parseReading("0"), 0);
  assert.equal(parseReading("12.55"), null);
  assert.equal(parseReading("-4"), null);
  assert.equal(parseReading("abc"), null);
});

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await confirm(company, ME, "x", A, "10")));
  assert.ok("error" in (await confirm(company, ME, I, "x", "10")));
  assert.ok("error" in (await confirm(company, ME, I, A, "ten")));
  assert.equal(log.length, 0);
});

test("a confirmation goes to the database with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await confirm(company, ME, I, A, "130.5"), { ok: true });
  const line = log.find((x) => x.startsWith("core.log_fuel"))!;
  assert.ok(line.includes(ME) && line.includes("130.5"));
});

test("the overview shows waiting fuel, my assets and, only for watchers, the flags", async () => {
  useCorePool(fake([]));
  const watcher = await overview(company, ME, true);
  assert.equal(watcher.waiting[0].litres, 100);
  assert.equal(watcher.mine[0].lastReading, 120.5);
  assert.equal(watcher.flags[0].tag, "GEN-001");
  const log: string[] = [];
  useCorePool(fake(log));
  const other = await overview(company, ME, false);
  assert.equal(other.flags.length, 0);
  assert.equal(log.some((x) => x.includes("fuel_flags")), false);
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "reading_not_higher: the meter reading must be higher than the last one (300.0)" }));
  const out = await confirm(company, ME, I, A, "100");
  assert.ok("error" in out && out.error === "The meter reading must be higher than the last one for this asset.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});
