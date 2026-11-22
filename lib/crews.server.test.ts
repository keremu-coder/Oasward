import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { decideSheet, endCasual, overview, proposeCasual, sayWhy, submitSheet, verifyCasual } from "./crews.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const W = "55555555-5555-4555-8555-555555555555";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; noEvidence?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(propose_casual_worker|verify_casual_worker|end_casual_worker|submit_crew_sheet|decide_crew_sheet)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.evidence_objects where subject_type")) return { rows: opts.noEvidence ? [] : [{ id: "66666666-6666-4666-8666-666666666666" }] };
      if (text.includes("from core.casual_workers w")) return { rows: [{ id: W, name: "Sule Musa", trade: "Welder", daily_rate_minor: "150000", bank_name: "Zenith", account_number: "1111111111", state: "VERIFIED", proposed_by: ME, verified_at: "2026-11-01", display_name: "Chidi" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const rate = { name: "Sule Musa", trade: "Welder", naira: "1,500", bank: "Zenith", account: "1111111111" };
  assert.ok("error" in (await proposeCasual(company, ME, { ...rate, name: "Su" })));
  assert.ok("error" in (await proposeCasual(company, ME, { ...rate, trade: "" })));
  assert.ok("error" in (await proposeCasual(company, ME, { ...rate, account: "123" })));
  assert.ok("error" in (await proposeCasual(company, ME, { ...rate, naira: "lots" })));
  assert.ok("error" in (await verifyCasual(company, ME, "x")));
  assert.ok("error" in (await endCasual(company, ME, "x")));
  const ok = [{ worker: W, days: 1 }];
  assert.ok("error" in (await submitSheet(company, ME, { project: "x", date: "2026-11-20", lines: ok })));
  assert.ok("error" in (await submitSheet(company, ME, { project: P, date: "yesterday", lines: ok })));
  assert.ok("error" in (await submitSheet(company, ME, { project: P, date: "2026-11-20", lines: [] })));
  assert.ok("error" in (await submitSheet(company, ME, { project: P, date: "2026-11-20", lines: [{ worker: W, days: 2 }] })));
  assert.ok("error" in (await submitSheet(company, ME, { project: P, date: "2026-11-20", lines: [{ worker: "x", days: 1 }] })));
  assert.ok("error" in (await decideSheet(company, ME, "x", "approve", "a good reason here")));
  assert.ok("error" in (await decideSheet(company, ME, W, "maybe", "a good reason here")));
  assert.ok("error" in (await decideSheet(company, ME, W, "approve", "short")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await proposeCasual(company, ME, { name: "Sule Musa", trade: "Welder", naira: "1,500", bank: "Zenith", account: "1111 111111" }), { ok: true });
  assert.deepEqual(await verifyCasual(company, ME, W), { ok: true });
  assert.deepEqual(await endCasual(company, ME, W), { ok: true });
  assert.deepEqual(await submitSheet(company, ME, { project: P, date: "2026-11-20", lines: [{ worker: W, days: 0.5 }] }), { ok: true });
  assert.deepEqual(await decideSheet(company, ME, W, "approve", "crew was on site all day"), { ok: true });
  for (const name of ["propose_casual_worker", "verify_casual_worker", "end_casual_worker", "submit_crew_sheet", "decide_crew_sheet"]) assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  assert.ok(log.some((x) => x.startsWith("core.propose_casual_worker") && x.includes("150000") && x.includes("1111111111")));
});

test("confirming needs accepted evidence from someone else", async () => {
  useCorePool(fake([], { noEvidence: true }));
  const r = await verifyCasual(company, ME, W);
  assert.ok("error" in r && r.error.includes("in person"));
});

test("the overview shows workers", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.workers[0].last4, "1111");
  assert.equal(o.workers[0].mineProposed, true);
});

test("database refusals become plain words", async () => {
  useCorePool(fake([], { failWith: "worker_not_payable: Sule is not confirmed" }));
  const r = await decideSheet(company, ME, W, "approve", "crew was on site all day");
  assert.ok("error" in r && r.error.includes("90 days"));
  assert.ok(sayWhy(new Error("odd")).includes("Nothing was changed"));
});
