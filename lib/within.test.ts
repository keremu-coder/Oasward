import assert from "node:assert/strict";
import { test } from "node:test";
import { within } from "./within";

test("the signal is quiet at first and stops the request after the time", async () => {
  const signal = within(30);
  assert.equal(signal.aborted, false);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(signal.aborted, true);
});

test("a request that is still waiting is cancelled when the time is up", async () => {
  const signal = within(20);
  const slow = new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped"))));
  await assert.rejects(slow, /stopped/);
});
