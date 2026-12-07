import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { morning, shape } from "./morning.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const company = { tenant: T, owner: ME };

const RAW = {
  as_of: "2026-11-22T08:00:00Z", out_today_minor: 50000000, out_today_count: 2, foreign_out_today: 1, approved_not_sent_minor: 70000000, approved_not_sent_count: 1,
  waiting: [{ kind: "crew_sheets_to_approve", count: 2, oldest_days: 3 }, { kind: "odd_new_kind", count: 1, oldest_days: 0 }],
  red: [{ domain: "payment", detail: "Supplier changed account", amount_minor: 1850000000, who: "Amaka", at: "2026-11-22T07:00:00Z" }],
  findings: { high: 1, medium: 2, low: 0 }, projects: [{ code: "FS-01", name: "Flowline", budget: 1000, spent: 900, held_back: 50, used_pct: 95 }],
};

function fake(opts: { failWith?: string; raw?: Record<string, unknown> } = {}): Pool {
  const client = {
    async query() {
      if (opts.failWith) throw new Error(opts.failWith);
      return { rows: [{ v: opts.raw ?? RAW }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("the answer is shaped for the screen, with a place to go for each kind", () => {
  const m = shape(RAW);
  assert.equal(m.outTodayMinor, 50000000);
  assert.equal(m.waiting[0].href, "/crews");
  assert.equal(m.waiting[0].label, "Crew sheets to approve");
  assert.equal(m.waiting[1].href, "/procurement");   // an unknown kind still shows, with a safe link
  assert.equal(m.red[0].href, "/held-payments");
  assert.equal(m.red[0].amountMinor, 1850000000);
  assert.deepEqual(m.findings, { high: 1, medium: 2, low: 0 });
  assert.equal(m.projects[0].usedPct, 95);
});

test("a seat that may not read the audit gets no findings, and an empty answer still shapes", () => {
  assert.equal(shape({ ...RAW, findings: null }).findings, null);
  const empty = shape({});
  assert.equal(empty.waiting.length, 0);
  assert.equal(empty.red.length, 0);
  assert.equal(empty.projects.length, 0);
  assert.equal(empty.outTodayMinor, 0);
});

test("one read-only call with the person's own identity", async () => {
  useCorePool(fake());
  const r = await morning(company, ME);
  assert.ok("ok" in r && r.ok.outTodayCount === 2);
  assert.ok("ok" in r && r.ok.red.length === 1);
});

test("refusals become plain words", async () => {
  useCorePool(fake({ failWith: "permission_denied: morning.view" }));
  const r = await morning(company, ME);
  assert.ok("error" in r && r.error.includes("does not see"));
  useCorePool(fake({ failWith: "connection lost" }));
  const q = await morning(company, ME);
  assert.ok("error" in q && q.error.includes("did not answer"));
});
