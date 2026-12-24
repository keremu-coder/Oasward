// Browser smoke test: the built app, a real Chromium, the public pages. Run by CI after `npm run build` and `npm start`.
// Fails on: a page that does not answer 200, a script error, a content-security-policy violation, a missing security header,
// or an API route that answers success to a caller with no sign-in.
import { launchBrowser } from "./browser.mjs";

const base = process.env.SMOKE_URL ?? "http://localhost:3000";
const pages = ["/", "/practice", "/register", "/privacy", "/terms"];
const problems = [];
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });

for (const path of pages) {
  const page = await context.newPage();
  const seen = [];
  page.on("pageerror", (error) => seen.push(`script error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) seen.push(`console error: ${message.text()}`);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      console.error(`csp violation: ${event.violatedDirective} ${event.blockedURI} at ${event.sourceFile}:${event.lineNumber}:${event.columnNumber} sample=${(event.sample || "").slice(0, 80)}`);
    });
  });
  const open = new Set();
  page.on("request", (r) => open.add(r.url()));
  page.on("requestfinished", (r) => open.delete(r.url()));
  page.on("requestfailed", (r) => open.delete(r.url()));
  const response = await page.goto(base + path, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  if (open.size) console.log(`${path}: still loading after 2.5 seconds: ${[...open].join(", ")}`);
  if (!response || response.status() !== 200) problems.push(`${path}: status ${response?.status()}`);
  const headers = response?.headers() ?? {};
  for (const name of ["content-security-policy", "strict-transport-security", "x-content-type-options", "x-frame-options"]) {
    if (!headers[name]) problems.push(`${path}: missing header ${name}`);
  }
  if (/unsafe-inline/.test((headers["content-security-policy"] ?? "").split(";").find((d) => d.trim().startsWith("script-src")) ?? "")) problems.push(`${path}: script policy allows inline scripts`);
  const words = (await page.locator("body").innerText()).trim().length;
  if (words < 20) problems.push(`${path}: page is empty`);
  // Known and harmless: a bundled library tests whether generator functions can be built with Function(...) inside try/catch.
  // The policy blocks it, the library carries on. Any other violation, or an eval from anywhere else, still fails.
  const known = (line) => /csp violation: script-src eval at \S+\/_next\/static\/chunks\/485-/.test(line) || /Refused to evaluate a string as JavaScript because 'unsafe-eval'/.test(line);
  for (const line of seen) if (!known(line)) problems.push(`${path}: ${line}`);
  await page.close();
}

for (const path of ["/api/core/me", "/api/core/payables", "/api/core/morning", "/api/registry"]) {
  const response = await context.request.get(base + path);
  if (response.status() < 400) problems.push(`${path}: answered ${response.status()} with no sign-in`);
}

await browser.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`smoke ok: ${pages.length} pages, headers, no script or policy errors, API closed to strangers`);
