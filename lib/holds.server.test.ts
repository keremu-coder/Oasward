import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { cleanDecision, decideHeldPayment, listHeldPayments, sayWhy } from "./holds.server";

const T = "11111111-1111-4111-8111-111111111111";
const who = { tenant: T, owner: T };
const good = { hold: T, decision: "release", reason: "Supplier confirmed by phone call", key: "abcdef123456" };

function fake(log: string[], failWith?: string): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] === "core.release_hold" ? "release_hold:" + JSON.stringify(values) : text.trim().split(/[\s(]/)[0] + ":" + text.includes("core.critical_holds"));
      if (failWith && text.includes("release_hold")) throw new Error(failWith);
      if (text.includes("core.critical_holds")) return { rows: [{ id: T, subject_ref: T, amount_minor: "58000000000", currency: "NGN", reason: "Payment held: invoice_exception", state: "ACTIVE", created_at: "2026-11-19T01:00:00Z", supplier: "Okoro Supplies Ltd", missing: ["independent_confirmation"] }] };
      if (text.includes("release_hold")) return { rows: [{ result: { state: "RELEASED_BY_OWNER" } }] };
      return { rows: [{ id: T }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input is refused before the database is touched", async () => {
  const app: string[] = [];
  useCorePool(fake(app));
  useCorePool(fake([]), "auth");
  for (const bad of [{ ...good, hold: "nope" }, { ...good, decision: "override" }, { ...good, reason: "ok" }, { ...good, key: "short" }, { ...good, key: "bad key with spaces" }])
    assert.ok("error" in (await decideHeldPayment(who, bad)));
  assert.deepEqual(app, []);
  assert.deepEqual(cleanDecision({ ...good, reason: "  Supplier confirmed by phone call  " }), { ...good, reason: "Supplier confirmed by phone call" });
});

test("a decision records fresh authentication with the auth login and never asks to override the policy", async () => {
  const app: string[] = [];
  const auth: string[] = [];
  useCorePool(fake(app));
  useCorePool(fake(auth), "auth");
  const out = await decideHeldPayment(who, good);
  assert.deepEqual(out, { ok: true, state: "RELEASED_BY_OWNER" });
  assert.equal(auth.some((line) => line.includes("record_step_up") || line.startsWith("select")), true);
  const call = app.find((line) => line.startsWith("release_hold:"))!;
  assert.ok(call.includes('"abcdef123456"') && call.includes("false") && call.includes("held-screen"));
});

test("database refusals become plain sentences with no database text", async () => {
  useCorePool(fake([], "policy_conditions_unmet: accepted evidence is missing: independent_confirmation"));
  useCorePool(fake([]), "auth");
  const out = await decideHeldPayment(who, good);
  assert.ok("error" in out && /evidence is still missing/.test(out.error) && !/policy_conditions_unmet|independent_confirmation/.test(out.error));
  assert.match(sayWhy(new Error("something odd happened at 10.0.0.1")), /Nothing was changed/);
});

test("the list shows amount in kobo, the supplier and what is still missing", async () => {
  useCorePool(fake([]));
  const list = await listHeldPayments(who);
  assert.equal(list.length, 1);
  assert.equal(list[0].amountMinor, 58000000000);
  assert.deepEqual(list[0].missingEvidence, ["independent_confirmation"]);
  assert.equal(list[0].supplier, "Okoro Supplies Ltd");
});
