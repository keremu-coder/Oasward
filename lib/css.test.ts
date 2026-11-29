import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const css = readFileSync(path.join(__dirname, "..", "app", "globals.css"), "utf8");

test("the quiet button style cannot reach the quiet state word on the home card, the level pill or a scan row", () => {
  // `quiet` is also a threat level and a row tone. A bare `.quiet { text-decoration: underline; ... }` underlined the whole home card.
  const bare = css.split("\n").filter((line) => /^\.quiet\s*\{/.test(line.trim()));
  assert.deepEqual(bare, [], "scope the button style as button.quiet");
  assert.match(css, /button\.quiet\s*\{[^}]*text-decoration: underline/);
});
