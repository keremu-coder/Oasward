import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const dir = path.join(__dirname, "..", "app", "practice");

test("the practice page is made-up bills only: it sends nothing, stores nothing and reads no company", () => {
  for (const file of ["book.tsx", "page.tsx"]) {
    const code = readFileSync(path.join(dir, file), "utf8");
    assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|\/api\/|door\.server|ledger/.test(code), `${file} must not touch the network, storage or a company`);
  }
});

test("the sign-in screen offers the sample bills, and that link does not open a company", () => {
  const desk = readFileSync(path.join(__dirname, "..", "app", "desk.tsx"), "utf8");
  assert.match(desk, /href="\/practice"/);
  assert.match(desk, /See sample bills before you sign in/);
});

test("the practice desk uses the same refusals, seat limits and chain words as the real desk", () => {
  const practice = readFileSync(path.join(dir, "book.tsx"), "utf8");
  const real = readFileSync(path.join(__dirname, "ledger.ts"), "utf8");
  const words = [
    "Procurement cannot release money. A different seat holds the second key.",
    "This seat does not release money.",
    "Nobody outside the bosses has counted this. Pay does not invent a count.",
    "Hard stop. Only the chairman can override, and the override is kept.",
    "Only finance or the owner can refuse a payment.",
    "You can request. You cannot release. Vendors tied to your family stay frozen.",
    "You count what arrived, under your own name. You cannot request or release money, and nobody can file a count for you.",
    "You may release a junior’s bill under the line. You cannot release an officer’s bill. You are one of them.",
    "Officers can all sign an officer’s bill. Those signatures are one hand. Yours is the other. An override stays in the record.",
    "The officers can all sign. Those signatures are one hand. They do not close the chain.",
    "The chain stops here until the owner sees it.",
    "Finance can close a junior bill only after the gate is a real count.",
    "Counted at the gate",
    "A real company",
    "Officer signatures",
  ];
  for (const text of words) {
    assert.ok(real.includes(text), `the real desk no longer says: ${text}`);
    assert.ok(practice.includes(text), `the practice desk does not say: ${text}`);
  }
});

test("the guided demo quotes only refusals the real desk gives, and touches nothing outside the page", () => {
  const demo = readFileSync(path.join(dir, "demo.tsx"), "utf8");
  assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|\/api\/|door\.server|ledger/.test(demo), "demo.tsx must not touch the network, storage or a company");
  const real = readFileSync(path.join(__dirname, "ledger.ts"), "utf8");
  for (const text of [
    "The other officers can all sign beside them. That is still one hand. Only the owner releases this.",
    "Nobody outside the bosses has counted this. Pay does not invent a count.",
    "Hard stop. Only the chairman can override, and the override is kept.",
    "This needs the chairman’s key.",
  ]) {
    assert.ok(real.includes(text), `the real desk no longer says: ${text}`);
    assert.ok(demo.includes(text), `the demo does not quote: ${text}`);
  }
});
