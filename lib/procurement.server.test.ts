import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { declareInterest, listSuppliers, proposeAccount, proposeSupplier, sayWhy, verifySupplier } from "./procurement.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: ME };

function fake(log: string[], failWith?: string): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (failWith && text.includes("core.")) throw new Error(failWith);
      if (text.includes("from core.suppliers")) return { rows: [{ id: S, name: "Okoro Supplies Ltd", registration_no: "RC-1", status: "pending_verification", proposed_by: ME, proposer: "Chidi", mine: "none" }] };
      if (text.includes("from core.supplier_bank_accounts")) return { rows: [{ id: T, supplier_id: S, bank_name: "Zenith", last4: "5678", account_name: "OKORO", status: "proposed" }] };
      return { rows: [{ id: S }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await proposeSupplier(company, ME, { name: "x", registration: "", tax: "" })));
  assert.ok("error" in (await verifySupplier(company, ME, "nope")));
  assert.ok("error" in (await proposeAccount(company, ME, { supplier: S, bank: "Zenith", accountNo: "12345", accountName: "OKORO" })));
  assert.ok("error" in (await proposeAccount(company, ME, { supplier: "bad", bank: "Zenith", accountNo: "1012345678", accountName: "OKORO" })));
  assert.ok("error" in (await declareInterest(company, ME, { supplier: S, relationship: "friend", note: "" })));
  assert.ok("error" in (await declareInterest(company, ME, { supplier: S, relationship: "family", note: "x" })));
  assert.deepEqual(log, []);
});

test("good input goes to the matching database function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await proposeSupplier(company, ME, { name: " Okoro Supplies Ltd ", registration: "RC-1", tax: "" }), { ok: true, id: S });
  assert.deepEqual(await proposeAccount(company, ME, { supplier: S, bank: "Zenith", accountNo: "1012 345 678", accountName: "OKORO" }), { ok: true, id: S });
  assert.deepEqual(await declareInterest(company, ME, { supplier: S, relationship: "none", note: "" }), { ok: true, id: S });
  const supplier = log.find((line) => line.startsWith("core.propose_supplier"))!;
  const account = log.find((line) => line.startsWith("core.propose_bank_account"))!;
  assert.ok(supplier.includes(ME) && supplier.includes('"Okoro Supplies Ltd"') && account.includes('"1012345678"'));
});

test("the list joins accounts to suppliers", async () => {
  useCorePool(fake([]));
  const list = await listSuppliers(company, ME);
  assert.equal(list[0].accounts[0].last4, "5678");
  assert.equal(list[0].mine, true);
  assert.equal(list[0].myDeclaration, "none");
});

test("database refusals become plain sentences with no database text", async () => {
  useCorePool(fake([], "separation_of_duties: the person who proposed a supplier cannot verify it"));
  const out = await verifySupplier(company, ME, S);
  assert.ok("error" in out && /different person/.test(out.error) && !/separation_of_duties/.test(out.error));
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
});
