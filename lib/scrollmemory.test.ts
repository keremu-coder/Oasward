import assert from "node:assert/strict";
import { test } from "node:test";
import { scrollMemory } from "./scrollmemory";

// Regression: switching tabs used to paint the new tab at the old tab's offset, then jump to the top,
// and a tab never kept its place. Each tab now has its own remembered offset.

test("a first visit starts at the top, whatever the previous tab's offset", () => {
  const m = scrollMemory();
  m.leave("home", 1800);
  assert.equal(m.enter("more", 5000), 0);
});

test("returning to a tab restores its own offset, not another tab's", () => {
  const m = scrollMemory();
  m.leave("home", 640);
  m.leave("holds", 2200);
  assert.equal(m.enter("home", 5000), 640);
  assert.equal(m.enter("holds", 5000), 2200);
});

test("a remembered offset is clamped to the tab's current height, so a shorter tab never shows empty space", () => {
  const m = scrollMemory();
  m.leave("holds", 2200);
  assert.equal(m.enter("holds", 900), 900);
  assert.equal(m.enter("holds", 0), 0);
});

test("bad input never produces a negative or fractional offset", () => {
  const m = scrollMemory();
  m.leave("home", -40);
  assert.equal(m.enter("home", 1000), 0);
  m.leave("home", Number.NaN);
  assert.equal(m.enter("home", 1000), 0);
  m.leave("home", 120.6);
  assert.equal(m.enter("home", 1000), 121);
  m.forget("home");
  assert.equal(m.enter("home", 1000), 0);
});
