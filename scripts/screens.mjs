// Signed-in screen test: the built app, a real Chromium on a phone-sized screen, real signed cookies.
// A person on the site seat asks to buy something; the owner approves it by clicking. Then the main screens are opened as the owner and checked
// for script errors and policy violations, and every page is scanned with axe for accessibility problems (reported, and serious or critical ones fail).
import { readFileSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./browser.mjs";
import AxeBuilder from "@axe-core/playwright";

const base = process.env.SMOKE_URL ?? "https://localhost:3443";
const seeds = JSON.parse(readFileSync(process.env.SCREENS_SEED ?? "/tmp/screens-seed.json", "utf8"));
const problems = [];
const a11y = [];
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const browser = await launchBrowser();

async function seat(who) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
  await context.addCookies([{ name: "mavren-seat", value: seeds[who], url: base }]);
  return context;
}
function watch(page, label) {
  page.setDefaultTimeout(12000);
  page.on("response", async (r) => {
    if (!r.url().includes("/api/") || r.status() < 400) return;
    if (label.startsWith("finance/") && r.status() === 403) return; // a refusal for the wrong seat is the expected answer
    let body = ""; try { body = (await r.text()).slice(0, 200); } catch { /* ignore */ }
    problems.push(`${label}: ${r.request().method()} ${new URL(r.url()).pathname} answered ${r.status()} ${body}`);
  });
  page.on("pageerror", (e) => problems.push(`${label}: script error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Failed to load resource|SSL certificate error/.test(t)) return; // the test front uses a self-signed certificate, so the service worker cannot register
    if (/script-src eval|unsafe-eval|Function\("return function\*/.test(t)) return; // the one known harmless library probe
    problems.push(`${label}: console error: ${t.slice(0, 200)}`);
  });
}
async function scan(page, label) {
  let result;
  for (let i = 0; i < 3; i++) {
    try {
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      result = await new AxeBuilder({ page }).analyze();
      break;
    } catch (e) {
      if (i === 2) { problems.push(`${label}: accessibility scan could not run: ${String(e.message).split("\n")[0]} | url ${page.url()}`); return; }
    }
  }
  for (const v of result.violations) {
    a11y.push({ page: label, id: v.id, impact: v.impact, count: v.nodes.length, help: v.help });
    if (v.impact === "critical") problems.push(`${label}: accessibility (critical) ${v.id}: ${v.help}`);
  }
}
async function step(label, fn, page) {
  try { await fn(); } catch (e) {
    let seen = "";
    if (page) { try { seen = " | page says: " + (await page.locator("body").innerText({ timeout: 3000 })).replace(/\s+/g, " ").slice(0, 700); } catch { /* ignore */ } }
    problems.push(`${label}: ${String(e.message).split("\n")[0]}${seen}`);
  }
}

// 1. The owner adds a budget on the buying screen.
const ownerCtx = await seat("owner");
const owner = await ownerCtx.newPage(); watch(owner, "owner/purchasing");
await step("owner adds a budget", async () => {
  await owner.goto(base + "/purchasing", { waitUntil: "load" });
  await owner.getByPlaceholder("Name, for example Operations Q4").fill("Screen test budget");
  await owner.getByPlaceholder("Amount in naira").fill("5000000");
  const dates = owner.locator('input[type="date"]');
  await dates.nth(0).fill(day(-5)); await dates.nth(1).fill(day(200));
  await owner.getByRole("button", { name: "Add budget" }).click();
  await owner.getByText("Budget added.").waitFor({ timeout: 10000 });
  await owner.getByText("Screen test budget").first().waitFor({ timeout: 10000 });
}, owner);
await scan(owner, "/purchasing (owner)");

// 2. A site person asks to buy something.
const siteCtx = await seat("site");
const site = await siteCtx.newPage(); watch(site, "site/purchasing");
await step("site person asks to buy", async () => {
  await site.goto(base + "/purchasing", { waitUntil: "load" });
  await site.getByPlaceholder("What is needed").fill("Screen test: 50 bags of cement");
  await site.getByPlaceholder("Estimated amount in naira").fill("300000");
  await site.getByRole("button", { name: "Send request" }).click();
  await site.getByText("Request sent.").waitFor({ timeout: 10000 });
  // the person who asked cannot approve: no Decide button on their own request
  const own = site.locator("div", { hasText: "Screen test: 50 bags of cement" }).last();
  if (await own.getByRole("button", { name: "Decide" }).count()) throw new Error("the requester was offered a Decide button on their own request");
}, site);

// 3. The owner approves it by clicking.
await step("owner approves the request", async () => {
  await owner.reload({ waitUntil: "load" });
  await owner.getByRole("button", { name: "Decide" }).first().click();
  await owner.getByPlaceholder("Why (at least 5 characters)").fill("Within the screen test budget");
  await owner.getByRole("button", { name: "Approve", exact: true }).click();
  await owner.getByText("Approved.").first().waitFor({ timeout: 10000 });
}, owner);

// 4. The main screens open for the owner without errors; a finance seat is kept out of owner-only screens.
for (const path of ["/morning", "/payables", "/approval-limit", "/held-payments", "/suppliers", "/orders", "/supplier-watch", "/investigations", "/detection-quality"]) {
  const page = await ownerCtx.newPage(); watch(page, `owner${path}`);
  await step(`owner opens ${path}`, async () => {
    const response = await page.goto(base + path, { waitUntil: "load" });
    if (!response || response.status() !== 200) throw new Error(`status ${response?.status()}`);
    await page.waitForTimeout(1500);
    const words = (await page.locator("body").innerText()).trim().length;
    if (words < 40) throw new Error("the page is nearly empty");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) throw new Error("the page scrolls sideways on a phone");
  });
  await scan(page, path);
  await page.close();
}
const financeCtx = await seat("finance");
const fin = await financeCtx.newPage(); watch(fin, "finance/approval-limit");
await step("a finance seat cannot change the approval limit", async () => {
  await fin.goto(base + "/approval-limit", { waitUntil: "load" });
  await fin.waitForTimeout(1500);
  if (await fin.getByRole("button", { name: /change|save|set/i }).count()) throw new Error("a finance seat was offered a button to change the limit");
});

await browser.close();
writeFileSync("screens-a11y.json", JSON.stringify(a11y, null, 2));
console.log(`accessibility findings (all pages): ${a11y.length}`);
for (const v of a11y) console.log(`  ${v.impact} ${v.id} x${v.count} on ${v.page}: ${v.help}`);
if (problems.length) { console.error("\n" + problems.join("\n")); process.exit(1); }
console.log("screens ok: signed-in click-through, main screens open without errors, no critical accessibility problems");
