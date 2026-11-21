import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { decidePayChange, decideRun, endWorker, overview, prepare, proposeWorker, requestPayChange, sayWhy, verifyWorker } from "./payroll.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const W = "33333333-3333-4333-8333-333333333333";
const R = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; accepted?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(propose_worker|verify_worker|end_worker|request_pay_change|decide_pay_change|prepare_payroll|decide_payroll)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.workers w")) return { rows: [{ id: W, name: "Ada Obi", job_title: "Cleaner", monthly_pay_minor: "4000000", bank_name: "Zenith", account_number: "0123456789", state: "PROPOSED", proposed_by: ME, verified_at: null, display_name: "Chidi" }] };
      if (text.includes("from core.worker_pay_changes")) return { rows: [] };
      if (text.includes("e.subject_type = 'worker'")) return { rows: [{ id: R, subject_ref: W, state: "ACCEPTED", submitted_by: R, display_name: "Amaka" }] };
      if (text.includes("from core.payroll_runs r")) return { rows: [{ id: R, month: "2026-11", total_minor: "10000000", line_count: 2, left_out_stale: 0, previous_total_minor: null, state: "PREPARED", prepared_by: ME, decision_reason: null, display_name: "Chidi" }] };
      if (text.includes("core.payroll_flags")) return { rows: [{ kind: "waiting", worker_id: W, detail: "added more than 7 days ago" }] };
      if (text.includes("evidence_type in ('inspection','physical_measurement')")) return { rows: opts.accepted === false ? [] : [{ id: R }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await proposeWorker(company, ME, { name: "Al", title: "Cleaner", naira: "40000", bank: "Zenith", account: "0123456789" })));
  assert.ok("error" in (await proposeWorker(company, ME, { name: "Ada Obi", title: "Cleaner", naira: "40000", bank: "Zenith", account: "12345" })));
  assert.ok("error" in (await proposeWorker(company, ME, { name: "Ada Obi", title: "Cleaner", naira: "lots", bank: "Zenith", account: "0123456789" })));
  assert.ok("error" in (await verifyWorker(company, ME, "x")));
  assert.ok("error" in (await endWorker(company, ME, "x")));
  assert.ok("error" in (await requestPayChange(company, ME, W, "50000", "short")));
  assert.ok("error" in (await decidePayChange(company, ME, R, "approve", "short")));
  assert.ok("error" in (await prepare(company, ME, "2026-13")));
  assert.ok("error" in (await decideRun(company, ME, R, "reject", "no")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await proposeWorker(company, ME, { name: "Ada Obi", title: "Cleaner", naira: "40,000", bank: "Zenith", account: "0123 456 789" }), { ok: true });
  await verifyWorker(company, ME, W);
  await endWorker(company, ME, W);
  await requestPayChange(company, ME, W, "50000", "annual rise agreed in review");
  await decidePayChange(company, ME, R, "approve", "agreed in review");
  await prepare(company, ME, "2026-11");
  await decideRun(company, ME, R, "approve", "");
  for (const name of ["propose_worker", "verify_worker", "end_worker", "request_pay_change", "decide_pay_change", "prepare_payroll", "decide_payroll"]) {
    assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  }
  assert.ok(log.find((x) => x.startsWith("core.propose_worker"))!.includes("4000000"));
  assert.ok(log.find((x) => x.startsWith("core.propose_worker"))!.includes("0123456789"));
});

test("confirming a worker needs accepted evidence from someone else", async () => {
  useCorePool(fake([], { accepted: false }));
  const none = await verifyWorker(company, ME, W);
  assert.ok("error" in none && /met this worker in person/.test(none.error));
});

test("the overview shows workers and runs, and flags only for watchers; account numbers are shortened", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME, true);
  assert.equal(o.workers[0].last4, "6789");
  assert.equal(JSON.stringify(o).includes("0123456789"), false);
  assert.equal(o.runs[0].totalMinor, 10000000);
  assert.equal(o.flags[0].name, "Ada Obi");
  const log: string[] = [];
  useCorePool(fake(log));
  assert.equal((await overview(company, ME, false)).flags.length, 0);
  assert.equal(log.some((x) => x.includes("payroll_flags")), false);
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "account_shared: another worker who has not left already uses this bank account" }));
  const out = await proposeWorker(company, ME, { name: "Ada Obi", title: "Cleaner", naira: "40000", bank: "Zenith", account: "0123456789" });
  assert.ok("error" in out && out.error === "Another worker who has not left already uses this bank account.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});
