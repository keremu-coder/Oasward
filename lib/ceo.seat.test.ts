import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-ceo-")));
process.env.MAVREN_SESSION_SECRET = "h".repeat(40);
process.env.OASWARD_LICENSED = "yes";
delete process.env.OASWARD_REGISTRY;
delete process.env.MAVREN_STORE;
mkdirSync("data", { recursive: true });
const OWNER_CODE = "yard-gate-19";
const CEO_CODE = "ceo-own-secret-55";
writeFileSync("data/codes.json", JSON.stringify({ owner: OWNER_CODE, amaka: "5521" }));

const req = (token: string | null, url = "http://127.0.0.1/api/x", init: RequestInit = {}) =>
  new Request(url, { ...init, headers: { ...(token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : {}), ...(init.headers ?? {}) } });

async function startCompany(name: string) {
  const door = await import("./door.server");
  const owner = req(await door.issueSeat("owner"));
  const made = await door.makeInvite(owner, { company: name, ceoName: "Ngozi Eze", contact: "0803 123 4567" });
  if ("error" in made) throw new Error(made.error);
  const reg = await door.redeemInvite({ code: made.code, company: name, ceoName: "Ngozi Eze", contact: "0803 123 4567", rc: "RC 1234567", ceoCode: CEO_CODE }, "ceo-phone");
  if ("error" in reg) throw new Error(reg.error);
  const ok = await door.decideRegistration(owner, made.id, "approve", OWNER_CODE, "");
  if ("error" in ok) throw new Error(ok.error);
  const started = await door.startRegisteredCompany(owner, made.id);
  if ("error" in started) throw new Error(started.error);
  return { door, owner, made, started };
}

test("the CEO chooses the code, the company starts with it, and the owner never sees it", async () => {
  const { door, owner, made, started } = await startCompany("Delta Marine Ltd");
  assert.match(started.signIn, /^\/\?company=co-/);
  const view = await door.registryView(owner);
  assert.ok(!("error" in view));
  const row = "items" in view ? view.items.find((item) => item.id === made.id) : undefined;
  assert.ok(row && !JSON.stringify(row).includes(CEO_CODE), "no code in the owner's list");
  assert.ok(!JSON.stringify(row).includes("ceoCode"));
  const weak = await door.makeInvite(owner, { company: "Weak Code Ltd", ceoName: "A B", contact: "0803 000 1111" });
  if ("error" in weak) throw new Error(weak.error);
  const bad = await door.redeemInvite({ code: weak.code, company: "Weak Code Ltd", ceoName: "A B", contact: "0803 000 1111", rc: "RC 7654321", ceoCode: "1234" }, "x");
  assert.ok("error" in bad, "a weak code is refused");
});

test("a company CEO sees only their company and cannot reach the install", async () => {
  const { door, started } = await startCompany("Creek Haulage Ltd");
  const token = await door.issueSeat("ceo", started.companyId);
  const person = await door.liveSeat(token);
  assert.ok(person, "the CEO seat is live");
  assert.equal(person!.id, "ceo");
  assert.equal(person!.company, started.companyId);
  assert.equal(door.isOwner(person), false);
  assert.equal(door.scopeOf(person!), started.companyId);

  const registry = await import("../app/api/registry/route");
  const list = await registry.GET(req(token));
  assert.equal(list.status, 403, "the CEO cannot read the registrations");
  const company = await import("../app/api/company/route");
  const add = await company.POST(req(token, "http://127.0.0.1/api/company", { method: "POST", body: JSON.stringify({ newCompany: "Sneaky Ltd" }) }));
  assert.ok(add.status >= 400, "the CEO cannot add a company to the install");
  const ledger = await import("../app/api/ledger/route");
  const mine = await ledger.GET(req(token));
  assert.equal(mine.status, 200);
  const body = await mine.json();
  assert.equal(body.person.id, "ceo");
  const adopt = await import("../app/api/adopt/route");
  const ownExport = await adopt.GET(req(token));
  assert.equal(ownExport.status, 200, "the company's own CEO can export their own company records");
  const eraseBook = await door.eraseAccount(req(token), "DELETE", true);
  assert.ok("error" in eraseBook && eraseBook.status === 403, "a customer CEO cannot bypass the formal company offboarding and evidence-retention process");

  const ownerCode = await door.giveCode(req(token), "owner", "taken-over-99");
  assert.ok("error" in ownerCode, "the CEO cannot change the owner's code");
});

test("the CEO signs in with their own code on their own company's door, and the owner's door refuses it", async () => {
  const { door, started } = await startCompany("Marsh Cement Ltd");
  const right = await door.beginSignIn("ceo", CEO_CODE, "ceo-phone", started.companyId);
  assert.ok(!("error" in right), "error" in right ? right.error : "");
  const wrong = await door.beginSignIn("ceo", "not-the-code-00", "ceo-phone", started.companyId);
  assert.ok("error" in wrong, "a wrong code opens nothing");
  const home = await door.beginSignIn("ceo", CEO_CODE, "ceo-phone", "home");
  assert.ok("error" in home, "the owner's door has no CEO seat");
  const state = await door.doorState(false, started.companyId, false);
  assert.ok(JSON.stringify(state).includes("ceo"), "the company door lists its chief executive");
  const forged = await door.liveSeat(await door.issueSeat("ceo", "home"));
  assert.equal(forged, null, "a CEO seat does not open the home book");
  const other = await door.liveSeat(await door.issueSeat("owner"));
  assert.equal(other?.id, "owner");
});

test("a chief executive changes their own code, and the owner can reset a lost one", async () => {
  const { door, owner, made, started } = await startCompany("Reed Logistics Ltd");
  const seat = async () => req(await door.issueSeat("ceo", started.companyId));

  assert.ok("error" in (await door.changeOwnCode(await seat(), "wrong-code-123", "brand-new-code-9")), "the current code is needed");
  assert.ok("error" in (await door.changeOwnCode(await seat(), CEO_CODE, "short")), "a weak new code is refused");
  assert.ok("error" in (await door.changeOwnCode(await seat(), CEO_CODE, CEO_CODE)), "the same code is refused");
  assert.ok("error" in (await door.changeOwnCode(owner, CEO_CODE, "brand-new-code-9")), "the owner's seat is not a chief executive's");
  assert.ok(!("error" in (await door.changeOwnCode(await seat(), CEO_CODE, "brand-new-code-9"))));
  assert.ok("error" in (await door.beginSignIn("ceo", CEO_CODE, "ceo-phone", started.companyId)), "the old code no longer opens");
  assert.ok(!("error" in (await door.beginSignIn("ceo", "brand-new-code-9", "ceo-phone", started.companyId))));

  const old = await door.issueSeat("ceo", started.companyId);
  assert.ok(!("error" in (await door.resetCeoCode(owner, made.id, OWNER_CODE, "temp-code-4242"))));
  assert.equal(await door.liveSeat(old), null, "a reset signs the chief executive's devices out");
  assert.ok(!("error" in (await door.beginSignIn("ceo", "temp-code-4242", "ceo-phone", started.companyId))));
  assert.ok("error" in (await door.resetCeoCode(owner, made.id, "not-the-code-1", "temp-code-5555")), "the owner code is typed again");
  assert.ok("error" in (await door.resetCeoCode(req(await door.issueSeat("ceo", started.companyId)), made.id, OWNER_CODE, "temp-code-5555")), "a chief executive cannot reset a code");
  assert.ok("error" in (await door.resetCeoCode(owner, "no-such-id", OWNER_CODE, "temp-code-5555")), "only a running company");
});

test("the install operator is not the customer owner while a customer company is open", async () => {
  const { door, started } = await startCompany("Estuary Industrial Ltd");
  assert.ok(!("error" in await door.openCompany(started.companyId, "owner")));
  const token = await door.issueSeat("owner");
  const operator = await door.liveSeat(token);
  assert.ok(operator);
  assert.equal(operator!.id, "owner");
  assert.equal(operator!.company, started.companyId);
  assert.equal(operator!.role, "witness");
  assert.equal(door.isOwner(operator), true, "the install identity remains identifiable");
  assert.equal(door.isCompanyOwner(operator), false, "the operator is not this company's owner");
  assert.equal(door.scopeOf(operator!), "home", "even an unguarded data read defaults to the platform workspace, never the selected customer");

  const enter = await import("../app/api/enter/route");
  assert.equal((await enter.GET(req(token))).status, 403, "the operator cannot inspect the customer sign-in door or staff roster");
  const company = await import("../app/api/company/route");
  const companyRead = await company.GET(req(token));
  assert.equal(companyRead.status, 403, "the operator cannot read customer company data");
  const ledger = await import("../app/api/ledger/route");
  assert.equal((await ledger.GET(req(token))).status, 403, "the operator cannot read the customer ledger");
  const coreMe = await import("../app/api/core/me/route");
  assert.equal((await coreMe.GET(req(token))).status, 403, "the operator is refused before customer core identity or records are loaded");
  const adopt = await import("../app/api/adopt/route");
  assert.equal((await adopt.GET(req(token))).status, 403, "the operator cannot export customer records");
  const supportReport = await import("../app/api/support/report/route");
  assert.equal((await supportReport.GET(req(token))).status, 403, "the operator cannot generate customer-specific support diagnostics");
  const holds = await import("../app/api/core/holds/route");
  assert.equal((await holds.GET(req(token))).status, 403, "the operator cannot access customer holds");
  const support = await import("../app/api/support/access/route");
  assert.equal((await support.GET(req(token))).status, 403, "the operator cannot manage customer support grants");
  const bank = await import("../app/api/bank/route");
  assert.equal((await bank.POST(req(token, "http://127.0.0.1/api/bank", { method: "POST", body: JSON.stringify({ action: "link" }) }))).status, 403,
    "the operator cannot link a customer's bank");
  const alerts = await import("../app/api/alert/route");
  assert.equal((await alerts.POST(req(token, "http://127.0.0.1/api/alert", { method: "POST", body: JSON.stringify({ email: "intruder@example.test" }) }))).status, 403,
    "the operator cannot change customer alerts");
  const certificate = await import("../app/api/certificate/route");
  assert.equal((await certificate.GET(req(token))).status, 403, "the operator cannot issue a customer certificate");
  const erased = await door.eraseAccount(req(token), "DELETE", true);
  assert.ok("error" in erased && erased.status === 403, "the operator cannot erase customer data");

  const returned = await company.POST(req(token, "http://127.0.0.1/api/company", { method: "POST", body: JSON.stringify({ open: "home" }) }));
  assert.equal(returned.status, 200, "the operator can safely return to the platform workspace");
  const home = await door.liveSeat(await door.issueSeat("owner"));
  assert.equal(home?.company, "home");
  assert.equal(home?.role, "chairman");
});
