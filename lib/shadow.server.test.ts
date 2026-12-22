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

test("a backfilled decision says it was copied later", async () => {
  const { backfill } = await import("./shadow.server");
  process.env.OASWARD_CORE_URL = "x";
  process.env.MAVREN_CORE_MIRROR = "on";
  const sql: string[] = [];
  const client = {
    async query(text: string, values?: unknown[]) {
      sql.push(text + (values ? " " + JSON.stringify(values) : ""));
      if (text.includes("legacy_org")) return { rows: [{ org: { tenant_id: T, owner_identity_id: T } }] };
      if (text.includes("shadow_state")) return { rows: [] };
      return { rows: [{ id: T }] };
    },
    release() {},
  };
  const pool: Pool = { query: client.query, connect: async () => client };
  useCorePool(pool);
  useCorePool(pool, "auth");
  await backfill({ key: "home", name: "Co", ownerName: "Owner" }, ledger({ p1: dec("chairman"), p2: dec("finance") }), [pay]);
  const call = sql.find((line) => line.includes("select core.shadow_decide")) ?? "";
  assert.equal(call.includes("copied later from the live book"), true);
  assert.equal(call.includes('"home:p1"'), true);
  assert.equal(sql.filter((line) => line.includes("select core.shadow_decide")).length, 1);
  delete process.env.MAVREN_CORE_MIRROR;
  delete process.env.OASWARD_CORE_URL;
});

test("a log line names the kind of failure and never copies text from the database", async () => {
  const { plainCause } = await import("./shadow.server");
  assert.equal(plainCause({ code: "23505", message: 'duplicate key value (Chinedu Okoro)' }), "23505");
  assert.equal(plainCause(new Error("fresh_authentication_required: verify again")), "fresh_authentication_required");
  assert.equal(plainCause(new Error("Amount 49,600,000 for Harbor Light failed")), "error");
  assert.equal(plainCause("weird"), "error");
  // The real driver gives every deliberate refusal our functions raise the generic SQLSTATE P0001. The coded word is the cause.
  const refused = (message: string) => Object.assign(new Error(message), { code: "P0001" });
  assert.equal(plainCause(refused("payment_frozen: the owner has frozen payments")), "payment_frozen");
  assert.equal(plainCause(refused("permission_denied: payment.instruct")), "permission_denied");
  assert.equal(plainCause(refused("owner_authority_required: only the owner")), "owner_authority_required");
  // P0001 with a message that is not one of our coded words reports the code, and no other database code is replaced by a word.
  assert.equal(plainCause(refused("Amount 49,600,000 for Harbor Light failed")), "P0001");
  assert.equal(plainCause(Object.assign(new Error("payment_frozen: x"), { code: "23505" })), "23505");
});
