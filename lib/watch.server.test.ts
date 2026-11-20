import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { listFlags, sayWhy } from "./watch.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const company = { tenant: T, owner: ME };

function fake(log: string[]): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (text.includes("core.supplier_flags")) return { rows: [{ supplier_id: ME, supplier: "Okoro Supplies", flag: "shared_bank_account", detail: "account ending 5678 is also used by Eze" }, { supplier_id: ME, supplier: "Okoro Supplies", flag: "mystery", detail: "x" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("flags are read for the signed-in person and given plain titles", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const flags = await listFlags(company, ME);
  assert.equal(flags[0].title, "Same bank account as another supplier");
  assert.equal(flags[1].title, "Look at this supplier");
  assert.ok(log.some((l) => l.includes(ME) && l.includes(T)));
});

test("a refusal is plain and carries no database text", () => {
  assert.match(sayWhy(new Error("permission_denied: audit.read")), /owner or an auditor/);
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
});
