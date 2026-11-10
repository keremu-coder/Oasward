import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmBlock,
  flagsFor,
  initialLedger,
  naira,
  paymentById,
  releaseBlock,
  statusOf,
  vendorSignals,
  vendorById,
} from "./ledger";

test("naira keeps the second digit under 100 million", () => {
  assert.equal(naira(49_750_000), "₦49.75m");
  assert.equal(naira(6_400_000), "₦6.4m");
  assert.equal(naira(10_400_000_000), "₦10.4bn");
});

test("family vendors and a shared account stay frozen", () => {
  const creek = vendorSignals(vendorById("creekline"));
  const foam = vendorSignals(vendorById("deltafoam"));
  assert.equal(creek.band, "blocked");
  assert.equal(foam.band, "blocked");
  assert.match(creek.lines.join(" "), /brother-in-law/);
  assert.match(foam.lines.join(" "), /same GTBank account/);
});

test("a split just under the line is one bill", () => {
  const ledger = initialLedger();
  const flags = flagsFor(paymentById("HK-4418"), ledger);
  assert.ok(flags.some((flag) => flag.code === "split"));
  assert.ok(flags.some((flag) => flag.code === "dodge"));
  assert.ok(flags.some((flag) => flag.code === "po"));
  assert.equal(statusOf(paymentById("HK-4418"), ledger), "hard");
});

test("an invoice that does not match the order is a hard stop", () => {
  const flags = flagsFor(paymentById("BM-7740"), initialLedger());
  assert.ok(flags.some((flag) => flag.code === "drift"));
});

test("finance cannot release a hard stop, the chairman can", () => {
  const finance = { ...initialLedger(), role: "finance" as const };
  const chairman = initialLedger();
  const payment = paymentById("CK-2201");
  assert.match(releaseBlock(payment, finance) ?? "", /Hard stop/);
  assert.equal(releaseBlock(payment, chairman), null);
});

test("a proved invoice under the line is ready for the second key", () => {
  const ledger = initialLedger();
  assert.equal(statusOf(paymentById("PW-0901"), ledger), "ready");
  assert.equal(releaseBlock(paymentById("PW-0901"), { ...ledger, role: "finance" }), null);
  assert.equal(statusOf(paymentById("PW-0902"), ledger), "needs-chairman");
});

test("site cannot confirm a job they requested", () => {
  const site = { ...initialLedger(), role: "site" as const };
  assert.match(confirmBlock(paymentById("ED-4411"), site) ?? "", /Another supervisor/);
  assert.equal(confirmBlock(paymentById("SC-3302"), site), null);
  assert.match(confirmBlock(paymentById("SC-3302"), { ...site, role: "finance" }) ?? "", /Only the site/);
});

test("procurement cannot release", () => {
  const ledger = { ...initialLedger(), role: "procurement" as const };
  assert.match(releaseBlock(paymentById("PW-0901"), ledger) ?? "", /cannot release/);
});
