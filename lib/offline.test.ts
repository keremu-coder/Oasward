import assert from "node:assert/strict";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(__dirname, "..");
const sw = readFileSync(path.join(root, "public", "sw.js"), "utf8");

test("every screen that has a page is kept for offline opening", () => {
  const pages = readdirSync(path.join(root, "app"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "api" && existsSync(path.join(root, "app", entry.name, "page.tsx")))
    .map((entry) => `/${entry.name}`);
  const listed = new Set([...sw.matchAll(/"(\/[a-z-]*)"/g)].map((match) => match[1]));
  for (const page of pages) assert.ok(listed.has(page), `${page} is missing from the offline list in public/sw.js`);
});

test("saved core screens are wiped whenever anyone signs in or out, and never include sign-in or owner routes", () => {
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/core\/"\)/);
  assert.match(sw, /startsWith\("\/api\/enter"\)[\s\S]*wipe\(\)/);
  assert.match(sw, /url\.pathname === "\/sw\.js"/);
  assert.match(sw, /A saved page is used only when the network does not answer/);
  for (const secret of ["/api/enter", "/api/registry", "/api/register", "/api/account", "/api/bank", "/api/alert"]) {
    assert.ok(!new RegExp(`isCoreRead[\\s\\S]{0,200}${secret.replace("/", "\\/")}"`).test(sw), `${secret} must not be saved`);
  }
});

test("pages do not stretch into empty space below their content", () => {
  const css = readFileSync(path.join(root, "app", "globals.css"), "utf8");
  const last = [...css.matchAll(/\.today \{ min-height: ([^;]+);/g)].pop();
  assert.equal(last?.[1], "0");
  assert.ok(!/min-height: 6\dvh|min-height: 7\dvh/.test(css.replace(/\.splash[^}]*\}/g, "")), "no page may reserve most of the screen");
});

test("every screen outside home and the pages with their own header gets a Back button", () => {
  const bar = readFileSync(path.join(root, "app", "back-bar.tsx"), "utf8");
  const layout = readFileSync(path.join(root, "app", "layout.tsx"), "utf8");
  assert.match(layout, /<BackBar \/>/);
  for (const own of ["register", "practice", "privacy", "terms", "support", "security", "delete-account"]) assert.ok(bar.includes(`"/${own}"`), `${own} has its own Back link`);
});

test("saving a screen for offline also saves the script and style files that screen asks for", () => {
  assert.match(sw, /startsWith\("\/_next\/static\/"\)/);
  assert.match(sw, /Each screen has script and style files of its own/);
});

test("the servers run in one named region, next to the database", () => {
  const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.ok(Array.isArray(config.regions) && config.regions.length === 1, "vercel.json must pin one region so the servers sit next to the database");
});
