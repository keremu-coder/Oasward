import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { closeHire, confirmDays, decideClaim, decideHire, logDays, overview, proposeHire, sayWhy, submitClaim } from "./hires.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const S = "44444444-4444-4444-8444-444444444444";
const H = "55555555-5555-4555-8555-555555555555";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(propose_hire|decide_hire|close_hire|log_hire_days|confirm_hire_days|submit_hire_claim|decide_hire_claim)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.hire_agreements a")) return { rows: [{ id: H, code: "FS-01", supplier: "Delta Cranes", kind: "EQUIPMENT", description: "50t crane", unit: "day", rate_minor: "5000000", agreed_units: "10", ceiling_minor: "50000000", state: "ACTIVE", proposed_by: ME, decision_reason: null, display_name: "Chidi", logged: "2", confirmed: "1.5", claimed: "1", certified: "0" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const good = { project: P, supplier: S, kind: "EQUIPMENT", description: "50t crane", unit: "day", naira: "50,000", units: "10" };
  assert.ok("error" in (await proposeHire(company, ME, { ...good, project: "x" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, supplier: "x" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, kind: "OTHER" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, description: "" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, naira: "lots" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, units: "0" })));
  assert.ok("error" in (await proposeHire(company, ME, { ...good, units: "2.25" })));
  assert.ok("error" in (await decideHire(company, ME, "x", "approve", "a good reason here")));
  assert.ok("error" in (await decideHire(company, ME, H, "maybe", "a good reason here")));
  assert.ok("error" in (await decideHire(company, ME, H, "approve", "short")));
  assert.ok("error" in (await closeHire(company, ME, "x")));
  assert.ok("error" in (await logDays(company, ME, { agreement: H, date: "today", units: "1", note: "" })));
  assert.ok("error" in (await logDays(company, ME, { agreement: H, date: "2026-11-20", units: "0", note: "" })));
  assert.ok("error" in (await confirmDays(company, ME, "abc", "confirm")));
  assert.ok("error" in (await confirmDays(company, ME, "5", "maybe")));
  assert.ok("error" in (await submitClaim(company, ME, { agreement: H, units: "1", invoice: "" })));
  assert.ok("error" in (await submitClaim(company, ME, { agreement: H, units: "-1", invoice: "INV-1" })));
  assert.ok("error" in (await decideClaim(company, ME, "x", "approve", "a good reason here")));
  assert.ok("error" in (await decideClaim(company, ME, H, "approve", "short")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await proposeHire(company, ME, { project: P, supplier: S, kind: "EQUIPMENT", description: "50t crane", unit: "day", naira: "50,000", units: "10" }), { ok: true });
  assert.deepEqual(await decideHire(company, ME, H, "approve", "the rate is fair"), { ok: true });
  assert.deepEqual(await closeHire(company, ME, H), { ok: true });
  assert.deepEqual(await logDays(company, ME, { agreement: H, date: "2026-11-20", units: "0.5", note: "wind" }), { ok: true });
  assert.deepEqual(await confirmDays(company, ME, "7", "confirm"), { ok: true });
  assert.deepEqual(await submitClaim(company, ME, { agreement: H, units: "1.5", invoice: "INV-1" }), { ok: true });
  assert.deepEqual(await decideClaim(company, ME, H, "approve", "days match the site log"), { ok: true });
  for (const name of ["propose_hire", "decide_hire", "close_hire", "log_hire_days", "confirm_hire_days", "submit_hire_claim", "decide_hire_claim"]) assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  assert.ok(log.some((x) => x.startsWith("core.propose_hire") && x.includes("5000000")));
});

test("the overview shows the hire with its days", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.agreements[0].confirmedUnits, 1.5);
  assert.equal(o.agreements[0].mine, true);
});

test("database refusals become plain words", async () => {
  useCorePool(fake([], { failWith: "claim_exceeds_confirmed: only 0.5 confirmed units are left to claim" }));
  const r = await submitClaim(company, ME, { agreement: H, units: "1", invoice: "INV-1" });
  assert.ok("error" in r && r.error.includes("confirmed units"));
  assert.ok(sayWhy(new Error("odd")).includes("Nothing was changed"));
});
