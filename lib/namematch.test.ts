import assert from "node:assert/strict";
import { test } from "node:test";
import { nameMatch } from "./namematch";

// These are the same cases as db/tests/56_name_match_gate.sql. If one side changes, the other must too.
const CASES: [string, string, boolean][] = [
  ["Okoro Supplies Ltd.", "OKORO SUPPLIES LIMITED", true],
  ["Okoro John", "John Okoro", true],
  ["Okoro Supplies", "Okoro Supplies and Services Nigeria", true],
  ["Okoro John", "Okoro Peter", false],
  ["Dangote", "Dangote Cement", false],
  ["Dangote", "DANGOTE LTD", true],
  ["", "Okoro Supplies", false],
  ["Okoro Supplies", "Okoro Supplies Global Trading Services Ventures", false],
  ["Eze Traders", "Chukwu Holdings", false],
  ["Ade Foods", "Personal Account Bola", false],
];

for (const [a, b, want] of CASES) {
  test(`name match: "${a}" and "${b}" is ${want}`, () => {
    assert.equal(nameMatch(a, b), want);
    assert.equal(nameMatch(b, a), want, "order does not matter");
  });
}
