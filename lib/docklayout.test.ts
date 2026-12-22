import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCK_BREATHING, dockSpace } from "./docklayout";

// Regression: the space under content was a guessed constant (96px, 104px, 92px...) in five places,
// so a taller bar (larger text, home indicator) covered the last control. It is now measured from the bar.

test("the space is everything from the bar's top edge to the foot of the screen, plus a little air", () => {
  // iPhone 11 Pro portrait: 812 tall, a 72px bar plus 34px home indicator inset.
  assert.equal(dockSpace({ viewportHeight: 812, dockTop: 812 - 106, rail: false }), 106 + DOCK_BREATHING);
});

test("a taller bar (larger system text) gets more space, never less", () => {
  const normal = dockSpace({ viewportHeight: 812, dockTop: 740, rail: false });
  const large = dockSpace({ viewportHeight: 812, dockTop: 700, rail: false });
  assert.ok(large > normal);
});

test("the side rail on wide screens takes no space at the foot", () => {
  assert.equal(dockSpace({ viewportHeight: 900, dockTop: 18, rail: true }), 0);
});

test("a bar that is not on screen, or nonsense numbers, take no space", () => {
  assert.equal(dockSpace({ viewportHeight: 812, dockTop: 900, rail: false }), 0);
  assert.equal(dockSpace({ viewportHeight: 0, dockTop: 0, rail: false }), 0);
  assert.equal(dockSpace({ viewportHeight: Number.NaN, dockTop: 700, rail: false }), 0);
});

test("fractions round up so a half pixel never hides the last line", () => {
  assert.equal(dockSpace({ viewportHeight: 812, dockTop: 739.4, rail: false }), Math.ceil(72.6 + DOCK_BREATHING));
});
