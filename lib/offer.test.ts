import assert from "node:assert/strict";
import { test } from "node:test";
import { CUSTOMERS, NOT_A_CUT, PROMISE, offerLine } from "./offer";

test("the fee is never a cut of money stopped", () => {
  const line = offerLine("oil", 2, 1, "over");
  assert.match(line, /A large oil company\. 2 sites\. 1 company\. Above ₦10 billion a year\./);
  assert.match(line, /A contract for the company\./);
  assert.ok(line.includes(NOT_A_CUT));
  assert.equal(line.includes("%"), false);
});

test("four buyers, and the promise does not say fraud is gone for good", () => {
  assert.deepEqual(
    CUSTOMERS.map((item) => item.id),
    ["small", "contractor", "oil", "group"],
  );
  assert.equal(PROMISE.includes("eliminat"), false);
  assert.match(PROMISE, /does not claim fraud is gone/);
});
