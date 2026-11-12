import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOk, codeProblem, hashSecretCode, isHashed } from "./codehash";

test("a code is kept as a salted hash that never contains the code", () => {
  const one = hashSecretCode("river-stone-7");
  const two = hashSecretCode("river-stone-7");
  assert.ok(isHashed(one));
  assert.notEqual(one, two, "each save uses a new salt");
  assert.equal(one.includes("river-stone-7"), false);
  assert.ok(codeOk(one, "river-stone-7"));
  assert.ok(codeOk(two, "river-stone-7"));
  assert.equal(codeOk(one, "river-stone-8"), false);
  assert.equal(codeOk(one, ""), false);
});

test("an old plain record still opens once, and a missing or broken record never does", () => {
  assert.ok(codeOk("5521", "5521"));
  assert.equal(codeOk("5521", "5522"), false);
  assert.equal(codeOk(undefined, "anything"), false);
  assert.equal(codeOk("scrypt$", "x"), false);
  assert.equal(codeOk("scrypt$zz$zz", "x"), false);
});

test("weak codes are refused, with a longer minimum for the owner", () => {
  assert.match(codeProblem("owner", "1234567") ?? "", /at least 8/);
  assert.match(codeProblem("other", "12345") ?? "", /at least 6/);
  assert.equal(codeProblem("other", "gate-04"), null);
  assert.match(codeProblem("other", "aaaaaaaa") ?? "", /repeated/);
  assert.match(codeProblem("owner", "12345678") ?? "", /in order/);
  assert.match(codeProblem("owner", "87654321") ?? "", /in order/);
  assert.match(codeProblem("owner", "Password") ?? "", /common/);
  assert.match(codeProblem("owner", "x".repeat(65)) ?? "", /too long/);
  assert.equal(codeProblem("owner", "  creek-light-41  "), null);
});
