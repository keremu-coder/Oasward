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
