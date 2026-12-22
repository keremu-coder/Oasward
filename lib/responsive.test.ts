import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Regressions for the responsive pass (docs/mobile/RESPONSIVE.md). They read the stylesheet because the layouts are CSS-only;
// the rendered sizes were checked in a browser (see the screenshot set), which a unit test cannot replace.
const css = readFileSync(join(import.meta.dirname, "..", "app", "globals.css"), "utf8");
const tail = css.slice(css.indexOf("Responsive pass"));

test("More becomes a card grid on tablets (2 columns) and desktops (3), not one stretched list", () => {
  assert.match(tail, /@media \(min-width: 768px\)\s*\{[\s\S]*?\.more\.more-v2 ul \{[^}]*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(tail, /@media \(min-width: 1000px\)\s*\{\s*\.more\.more-v2 ul \{[^}]*repeat\(3, minmax\(0, 1fr\)\)/);
});

test("the Decide count in the side rail sits at the end of the row, not on the label", () => {
  assert.match(tail, /\.dock \.badge \{[^}]*right: 12px/);
  assert.match(tail, /\.dock-icon \{ position: static; \}/);
});

test("a decision keeps a readable width on wide screens", () => {
  assert.match(tail, /\.decide \{ max-width: 880px/);
});

test("touch controls reach 44px, and the practice notice no longer touches the title under it", () => {
  assert.match(tail, /@media \(pointer: coarse\)[\s\S]*?min-height: 44px/);
  assert.match(tail, /\.shell > \.notice \{ margin: 0 0 16px; \}/);
});

test("Home is as wide as the header on large screens", () => {
  assert.match(tail, /\.oh \{ max-width: none; margin: 0; \}/);
});
