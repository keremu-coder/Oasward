import { test } from "node:test";
import assert from "node:assert/strict";
import { explainFlag, EXPLAINABLE } from "./watch.server";

const company = { tenant: "00000000-0000-4000-8000-000000000001" } as never;

test("only two flags can be explained away", () => {
  assert.deepEqual(EXPLAINABLE, ["repeated_invoice_amount", "shared_bank_account"]);
});

test("a flag that cannot be explained is refused before the database is touched", async () => {
  const r = await explainFlag(company, "me", { supplier: "s", flag: "account_changed_before", detail: "x", reason: "A long enough reason", days: 30 });
  assert.ok("error" in r);
});

test("a short reason or a bad number of days is refused", async () => {
  const a = await explainFlag(company, "me", { supplier: "s", flag: "repeated_invoice_amount", detail: "x", reason: "short", days: 30 });
  const b = await explainFlag(company, "me", { supplier: "s", flag: "repeated_invoice_amount", detail: "x", reason: "A long enough reason", days: 400 });
  assert.ok("error" in a && "error" in b);
});
