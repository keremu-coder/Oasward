import assert from "node:assert/strict";
import { test } from "node:test";
import { syncOutbox, type SendResult } from "./yard";

const ok: SendResult = { ok: true };
const script = (answers: (SendResult | "throw")[]) => {
  let i = 0;
  return async () => {
    const next = answers[i++];
    if (next === "throw") throw new Error("no signal");
    return next ?? ok;
  };
};

test("every change that is accepted is counted and nothing is left", async () => {
  const out = await syncOutbox(["a", "b", "c"], script([ok, ok, ok]));
  assert.deepEqual(out, { left: [], refused: 0, reason: null, signedOut: false, sent: 3 });
});

test("a dropped signal keeps the change that failed and every change after it", async () => {
  const out = await syncOutbox(["a", "b", "c"], script([ok, "throw"]));
  assert.deepEqual(out.left, ["b", "c"]);
  assert.equal(out.sent, 1);
  assert.equal(out.refused, 0);
});

test("a busy or broken server keeps the changes, it does not drop them", async () => {
  for (const status of [500, 502, 503, 429]) {
    const out = await syncOutbox(["a", "b"], script([{ ok: false, status }]));
    assert.deepEqual(out.left, ["a", "b"], `status ${status}`);
    assert.equal(out.refused, 0);
  }
});

test("a signed-out seat keeps the changes and says so", async () => {
  const out = await syncOutbox(["a", "b"], script([{ ok: false, status: 401 }]));
  assert.deepEqual(out.left, ["a", "b"]);
  assert.equal(out.signedOut, true);
});

test("a refusal is reported with the server's reason, and the changes built on it go with it", async () => {
  const out = await syncOutbox(["a", "b", "c"], script([ok, { ok: false, status: 403, error: "Only the owner can release that." }]));
  assert.equal(out.sent, 1);
  assert.equal(out.refused, 2);
  assert.equal(out.reason, "Only the owner can release that.");
  assert.deepEqual(out.left, []);
});

test("an empty outbox does nothing", async () => {
  const out = await syncOutbox([], script([]));
  assert.deepEqual(out, { left: [], refused: 0, reason: null, signedOut: false, sent: 0 });
});
