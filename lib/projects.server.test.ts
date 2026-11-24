import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { chargePayment, chargePayroll, close, decide, decideChange, overview, propose, requestChange, chargeStock, sayWhy } from "./projects.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const Y = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(propose_project|decide_project|request_budget_change|decide_budget_change|charge_payment|charge_payroll|close_project)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.projects p")) return { rows: [{ id: P, code: "RD-01", name: "Road depot", budget_minor: "100000000", manager: Y, state: "ACTIVE", proposed_by: ME, decision_reason: null, manager_name: "Tunde", proposer: "Chidi", spent: "40000000" }] };
      if (text.includes("from core.project_budget_changes")) return { rows: [] };
      if (text.includes("from core.payments y")) return { rows: [{ id: Y, amount_minor: "5000000", state: "CONFIRMED", requested_by: Y, name: "Okoro Supplies", display_name: "Amaka" }] };
      if (text.includes("from core.payroll_runs r")) return { rows: [{ id: Y, month: "2026-10", total_minor: "20000000", prepared_by: Y, left_minor: "5000000" }, { id: P, month: "2026-09", total_minor: "20000000", prepared_by: Y, left_minor: "0" }] };
      if (text.includes("from core.memberships m")) return { rows: [{ id: ME, display_name: "Chidi", role: "owner" }] };
      if (text.includes("core.project_flags")) return { rows: [{ kind: "near_budget", project_id: P, detail: "spent 93 percent of the budget" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await propose(company, ME, { code: "R", name: "Road depot", naira: "1000000", manager: Y })));
  assert.ok("error" in (await propose(company, ME, { code: "RD-01", name: "Road depot", naira: "lots", manager: Y })));
  assert.ok("error" in (await propose(company, ME, { code: "RD-01", name: "Road depot", naira: "1000000", manager: "x" })));
  assert.ok("error" in (await decide(company, ME, P, "approve", "short")));
  assert.ok("error" in (await decide(company, ME, P, "maybe", "long enough reason")));
  assert.ok("error" in (await requestChange(company, ME, P, "0", "scope grew after survey")));
  assert.ok("error" in (await decideChange(company, ME, "x", "approve", "long enough reason")));
  assert.ok("error" in (await chargePayment(company, ME, P, "x")));
  assert.ok("error" in (await chargePayroll(company, ME, P, Y, "")));
  assert.ok("error" in (await close(company, ME, "x")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await propose(company, ME, { code: "RD-01", name: "Road depot", naira: "1,000,000", manager: Y }), { ok: true });
  await decide(company, ME, P, "approve", "budget looks right");
  await requestChange(company, ME, P, "1500000", "scope grew after survey");
  await decideChange(company, ME, Y, "approve", "scope grew after survey");
  await chargePayment(company, ME, P, Y);
  await chargePayroll(company, ME, P, Y, "50,000");
  await close(company, ME, P);
  for (const name of ["propose_project", "decide_project", "request_budget_change", "decide_budget_change", "charge_payment", "charge_payroll", "close_project"]) {
    assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  }
  assert.ok(log.find((x) => x.startsWith("core.propose_project"))!.includes("100000000"));
  assert.ok(log.find((x) => x.startsWith("core.charge_payroll"))!.includes("5000000"));
});

test("a seat without the watch permission sees no money it has no part in", async () => {
  useCorePool(fake([]));
  const other = await overview(company, "99999999-9999-4999-8999-999999999999", false);
  assert.equal(other.projects.length, 0);
  assert.equal(other.payments.length, 0);
  assert.equal(other.runs.length, 0);
  assert.equal(other.stock.length, 0);
  const proposer = await overview(company, ME, false);
  assert.equal(proposer.projects.length, 1);
  assert.equal(proposer.payments.length, 0);
});

test("the overview shows budgets, chargeable payments and payroll with something left; flags only for watchers", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME, true);
  assert.equal(o.projects[0].spentMinor, 40000000);
  assert.equal(o.payments[0].supplier, "Okoro Supplies");
  assert.equal(o.runs.length, 1);
  assert.equal(o.flags[0].project, "RD-01");
  const log: string[] = [];
  useCorePool(fake(log));
  assert.equal((await overview(company, ME, false)).flags.length, 0);
  assert.equal(log.some((x) => x.includes("project_flags")), false);
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "over_budget: this would take the project 3000000 above its budget" }));
  const out = await chargePayment(company, ME, P, Y);
  assert.ok("error" in out && out.error === "That would take the project above its budget. Ask for a budget increase first.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});

test("charging stock checks input, then calls the function with the person's identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await chargeStock(company, ME, "x", P)));
  assert.ok("error" in (await chargeStock(company, ME, P, "x")));
  assert.equal(log.length, 0);
  assert.ok("ok" in (await chargeStock(company, ME, P, P)));
  assert.ok(log.some((x) => x.startsWith("core.charge_issue") && x.includes(ME)));
});
