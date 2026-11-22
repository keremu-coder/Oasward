import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { decidePhase, overview, proposePhase, sayWhy, tagCost } from "./phases.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const OTHER = "99999999-9999-4999-8999-999999999999";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const F = "55555555-5555-4555-8555-555555555555";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(propose_phase|decide_phase|tag_cost_phase)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("core.my_projects")) return { rows: [{ id: P1 }] };
      if (text.includes("from core.projects p join")) return { rows: [
        { id: P1, code: "FS-01", name: "Flowline", budget_minor: "1000", state: "ACTIVE", manager: ME, manager_name: "Chidi", spent: "300" },
        { id: P2, code: "OT-02", name: "Other", budget_minor: "2000", state: "ACTIVE", manager: OTHER, manager_name: "Ada", spent: "0" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await proposePhase(company, ME, { project: "x", code: "FAB", name: "Fabrication", naira: "100" })));
  assert.ok("error" in (await proposePhase(company, ME, { project: P1, code: "F", name: "Fabrication", naira: "100" })));
  assert.ok("error" in (await proposePhase(company, ME, { project: P1, code: "FAB", name: "Fa", naira: "100" })));
  assert.ok("error" in (await proposePhase(company, ME, { project: P1, code: "FAB", name: "Fabrication", naira: "lots" })));
  assert.ok("error" in (await decidePhase(company, ME, "x", "approve", "a good reason here")));
  assert.ok("error" in (await decidePhase(company, ME, F, "maybe", "a good reason here")));
  assert.ok("error" in (await decidePhase(company, ME, F, "approve", "short")));
  assert.ok("error" in (await tagCost(company, ME, "abc", F)));
  assert.ok("error" in (await tagCost(company, ME, "12", "x")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await proposePhase(company, ME, { project: P1, code: "FAB", name: "Fabrication", naira: "5,000.50" }), { ok: true });
  assert.deepEqual(await decidePhase(company, ME, F, "approve", "the budget is fair"), { ok: true });
  assert.deepEqual(await tagCost(company, ME, "42", F), { ok: true });
  for (const name of ["propose_phase", "decide_phase", "tag_cost_phase"]) assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
  assert.ok(log.some((x) => x.startsWith("core.propose_phase") && x.includes("500050")));
});

test("a manager sees his projects; a watching seat sees all", async () => {
  useCorePool(fake([]));
  const mine = await overview(company, ME, false);
  assert.deepEqual(mine.projects.map((x) => x.code), ["FS-01"]);
  assert.equal(mine.projects[0].iAmManager, true);
  const all = await overview(company, ME, true);
  assert.deepEqual(all.projects.map((x) => x.code), ["FS-01", "OT-02"]);
});

test("database refusals become plain words", async () => {
  useCorePool(fake([], { failWith: "phase_over_budget: this would take the phase 5 above its budget" }));
  const r = await tagCost(company, ME, "42", F);
  assert.ok("error" in r && r.error.includes("above its budget"));
  assert.ok(sayWhy(new Error("odd")).includes("Nothing was changed"));
});
