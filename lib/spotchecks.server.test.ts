import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { draw, list, record } from "./spotchecks.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const CK = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: ME };

function fake(log: string[], failWith?: Error): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (failWith && /core\.(draw_spot_checks|list_spot_checks|record_spot_check)/.test(text)) throw failWith;
      if (text.includes("core.draw_spot_checks")) return { rows: [{ n: 3 }] };
      if (text.includes("core.list_spot_checks")) return { rows: [{ id: CK, drawn_on: new Date("2026-12-07T00:00:00Z"), payment_id: CK, amount_minor: "580000000", currency: "NGN", supplier_name: "Okoro Supplies Ltd", payment_state: "SUBMITTED", state: "open", result: null, checked_at: null, note: "", can_check: true }] };
      return { rows: [{}] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("a draw asks for 1 to 10 payments and says how many the database picked", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  for (const bad of [0, 11, 1.5, "x", null]) assert.ok("error" in (await draw(company, ME, bad)));
  assert.ok(!log.some((line) => line.startsWith("core.draw_spot_checks")));
  assert.deepEqual(await draw(company, ME, 3), { ok: true, drawn: 3 });
});

test("the list shows naira, the supplier and whether this seat may check", async () => {
  useCorePool(fake([]));
  const out = await list(company, ME);
  assert.ok("checks" in out);
  assert.equal(out.checks[0].naira, "5,800,000.00");
  assert.equal(out.checks[0].supplier, "Okoro Supplies Ltd");
  assert.equal(out.checks[0].canCheck, true);
  assert.equal(out.checks[0].drawnOn, "2026-12-07");
});

test("a result needs a real choice and a real check id before the database is called", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await record(company, ME, "nope", "matched", "Compared the invoice and the bank line")));
  assert.ok("error" in (await record(company, ME, CK, "guilty", "Compared the invoice and the bank line")));
  assert.ok(!log.some((line) => line.startsWith("core.record_spot_check")));
  assert.deepEqual(await record(company, ME, CK, "could_not_match", "Delivery note shows 10 units but the invoice charged 12"), { ok: true });
});

test("the database's refusals come back in plain words", async () => {
  for (const [why, pattern] of [["separation_of_duties: x", /took part/], ["note_required: x", /20 characters/], ["permission_denied: x", /cannot do this/], ["check_closed: x", /already recorded/]] as const) {
    useCorePool(fake([], new Error(why)));
    const out = await record(company, ME, CK, "matched", "Compared the invoice and the bank line");
    assert.ok("error" in out && pattern.test(out.error), why);
  }
});
