import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const desk = readFileSync(new URL("../app/desk.tsx", import.meta.url), "utf8");

test("the partial-success notice is shown on the page and stays until it is dismissed, not in a pop-up that a phone can swallow", () => {
  assert.equal(desk.includes("window.alert"), false, "no window.alert is left in the desk");
  assert.match(desk, /if \(typeof data\.notice === "string"\) setKeepNotice\(data\.notice\);/);
  const banner = desk.slice(desk.indexOf("{keepNotice ? ("), desk.indexOf("{notice && view !== \"decide\""));
  assert.match(banner, /role="alert"/);
  assert.match(banner, /onClick=\{\(\) => setKeepNotice\(null\)\}/);
  assert.match(banner, /I have read this/);
});

test("the banner is rendered in the signed-in shell, before any screen, so it shows on every tab", () => {
  const shell = desk.indexOf('<main className={`shell${dock ? " has-dock" : ""}`}>');
  assert.ok(shell > 0);
  assert.ok(desk.indexOf("{keepNotice ? (") > shell);
});
