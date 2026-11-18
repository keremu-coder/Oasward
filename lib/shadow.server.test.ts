import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { mirrorDecisions, newOwnerDecisions } from "./shadow.server";
import type { Ledger, Payment } from "./ledger";

const T = "11111111-1111-4111-8111-111111111111";
const ledger = (released: Ledger["released"] = {}, rejected: Ledger["rejected"] = {}) => ({ released, rejected }) as unknown as Ledger;
const dec = (by: string, reason = "Checked the delivery with the supplier") => ({ at: "2026-11-18", by, override: false, reason }) as never;
const pay = { id: "p1", amount: 2_500_000, purpose: "Cement", currency: "NGN" } as unknown as Payment;

function fake(sql: string[], failOn?: string): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      sql.push(text + (values ? " " + JSON.stringify(values) : ""));
      if (failOn && text.includes(failOn)) throw new Error("boom: detail");
      if (text.includes("legacy_org")) return { rows: [{ org: { tenant_id: T, owner_identity_id: T } }] };
      return { rows: [{ id: T }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("only new owner decisions are picked, and a short reason is made long enough", () => {
  const before = ledger({ old: dec("chairman") });
  const after = ledger({ old: dec("chairman"), p1: dec("chairman"), p2: dec("finance") }, { p3: dec("chairman", "no") });
  const got = newOwnerDecisions(before, after);
  assert.deepEqual(got.map((d) => [d.payment, d.decision]), [["p1", "release"], ["p3", "reject"]]);
  assert.equal(got[1].reason.length >= 10, true);
});

test("the mirror stays off unless switched on", async () => {
  process.env.OASWARD_CORE_URL = "x";
  delete process.env.MAVREN_CORE_MIRROR;
  const sql: string[] = [];
  useCorePool(fake(sql));
  useCorePool(fake(sql), "auth");
  assert.equal(await mirrorDecisions({ key: "home", name: "Co", ownerName: "Owner" }, [{ payment: "p1", decision: "release", reason: "Long enough reason" }], [pay]), 0);
  assert.deepEqual(sql, []);
});

test("a decision is copied in kobo with a fresh authentication, and a failure never throws", async () => {
  process.env.OASWARD_CORE_URL = "x";
  process.env.MAVREN_CORE_MIRROR = "on";
  const sql: string[] = [];
  useCorePool(fake(sql));
  useCorePool(fake(sql), "auth");
  const d = [{ payment: "p1", decision: "release" as const, reason: "Long enough reason" }];
  assert.equal(await mirrorDecisions({ key: "home", name: "Co", ownerName: "Owner" }, d, [pay]), 1);
  const call = sql.find((line) => line.includes("shadow_decide")) ?? "";
  assert.equal(call.includes('"250000000"'), true);
  assert.equal(call.includes('"home:p1"'), true);
  assert.equal(sql.some((line) => line.includes("record_step_up")), true);

  const broken: string[] = [];
  useCorePool(fake(broken, "shadow_decide"));
  useCorePool(fake(broken), "auth");
  assert.equal(await mirrorDecisions({ key: "home", name: "Co", ownerName: "Owner" }, d, [pay]), 0);
  // A payment the live book does not know, or with no amount, is skipped.
  assert.equal(await mirrorDecisions({ key: "home", name: "Co", ownerName: "Owner" }, [{ payment: "nope", decision: "release", reason: "Long enough reason" }], [pay]), 0);
  delete process.env.MAVREN_CORE_MIRROR;
  delete process.env.OASWARD_CORE_URL;
});
