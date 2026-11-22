import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { confirmRate, overview, recordRate, sayWhy, toKobo } from "./rates.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(record_fx_rate|confirm_fx_rate)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.fx_rates r")) return { rows: [{ id: R, currency: "USD", kobo_per_unit: "150050", source_note: "CBN rate", recorded_by: ME, recorded_at: "2026-11-22T09:00:00Z", recorder: "Amaka", confirmer: null, usable: false }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("naira per unit becomes kobo without floating point", () => {
  assert.equal(toKobo("1500"), 150000);
  assert.equal(toKobo("1,500.5"), 150050);
  assert.equal(toKobo("1500.05"), 150005);
  assert.equal(toKobo("0"), null);
  assert.equal(toKobo("abc"), null);
  assert.equal(toKobo("-5"), null);
  assert.equal(toKobo("1500.123"), null);
  assert.equal(toKobo("99999999"), null);
});

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await recordRate(company, ME, { currency: "dollar", nairaPerUnit: "1500", source: "CBN rate" })));
  assert.ok("error" in (await recordRate(company, ME, { currency: "NGN", nairaPerUnit: "1", source: "CBN rate" })));
  assert.ok("error" in (await recordRate(company, ME, { currency: "USD", nairaPerUnit: "free", source: "CBN rate" })));
  assert.ok("error" in (await recordRate(company, ME, { currency: "USD", nairaPerUnit: "1500", source: "x" })));
  assert.ok("error" in (await confirmRate(company, ME, "nope")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function in kobo with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await recordRate(company, ME, { currency: "usd", nairaPerUnit: "1500.50", source: "CBN rate of the day" }), { ok: true });
  assert.deepEqual(await confirmRate(company, ME, R), { ok: true });
  assert.ok(log.some((x) => x.startsWith("core.record_fx_rate") && x.includes("150050") && x.includes(ME) && x.includes("USD")));
  assert.ok(log.some((x) => x.startsWith("core.confirm_fx_rate") && x.includes(R)));
});

test("the overview shows kobo as naira and whether the rate is in use", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.rates[0].nairaPerUnit, "1500.50");
  assert.equal(o.rates[0].mine, true);
  assert.equal(o.rates[0].usable, false);
});

test("database refusals become plain words", async () => {
  useCorePool(fake([], { failWith: "separation_of_duties: nobody confirms the rate they recorded" }));
  const r = await confirmRate(company, ME, R);
  assert.ok("error" in r && r.error.includes("different person"));
  assert.ok(sayWhy(new Error("something odd")).includes("Nothing was changed"));
});
