import assert from "node:assert/strict";
import { test } from "node:test";
import { CUSTOMERS, MOVES, NOT_A_CUT, PROMISE, SCALE, offerLine } from "./offer";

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
  assert.equal(SCALE.join(" ").includes("fraud is gone"), false);
  assert.equal(SCALE.some((line) => /plug into the bank/.test(line) && /does not plug/.test(line)), true);
  assert.equal(SCALE.some((line) => line.startsWith("A.")), true);
  assert.equal(SCALE.some((line) => line.startsWith("B.")), true);
  assert.equal(SCALE.some((line) => line.startsWith("C.")), true);
  assert.match(MOVES.join(" "), /60/);
  assert.match(MOVES.join(" "), /licence/);
  assert.equal(MOVES.join(" ").includes("%"), false);
});

test("the offer can be paid every month or every year, and neither is a cut", () => {
  const year = offerLine("small", 1, 1, "under", "year");
  const month = offerLine("small", 1, 1, "under", "month");
  assert.match(year, /Paid once a year\./);
  assert.match(month, /Paid every month\./);
  assert.equal(offerLine("small", 1, 1, "under"), year, "yearly is the default");
  for (const line of [year, month]) {
    assert.ok(line.includes(NOT_A_CUT));
    assert.equal(line.includes("%"), false);
  }
});
