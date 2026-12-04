import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { totp } from "./totp";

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

test("the group owner retains oversight across companies while the CEO stays company-bound", async () => {
  const { door, started } = await startCompany("Estuary Industrial Ltd");
  assert.ok(!("error" in await door.openCompany(started.companyId, "owner")));
  const token = await door.issueSeat("owner");
  const owner = await door.liveSeat(token);
  assert.ok(owner);
  assert.equal(owner!.id, "owner");
  assert.equal(owner!.company, started.companyId);
  assert.equal(owner!.role, "chairman");
  assert.equal(door.isCompanyOwner(owner), true);
  assert.equal(door.scopeOf(owner!), undefined);

  const company = await import("../app/api/company/route");
  assert.equal((await company.GET(req(token))).status, 200);
  const ledger = await import("../app/api/ledger/route");
  assert.equal((await ledger.GET(req(token))).status, 200);
  const enter = await import("../app/api/enter/route");
  assert.equal((await enter.GET(req(token))).status, 200);
  const adopt = await import("../app/api/adopt/route");
  assert.equal((await adopt.GET(req(token))).status, 200);

  const ceoToken = await door.issueSeat("ceo", started.companyId);
  const ceo = await door.liveSeat(ceoToken);
  assert.ok(ceo);
  assert.equal(door.isCompanyOwner(ceo), true);
  assert.equal(door.scopeOf(ceo!), started.companyId);
  assert.ok("error" in await door.openCompany("home", "ceo"));
});

test("group owner and subsidiary CEO prove their own separate owner factors", async () => {
  const { door, started } = await startCompany("Harbour Energy Services Ltd");

  const ownerSetup = await door.beginSignIn("owner", OWNER_CODE, "owner-phone", "home");
  if ("error" in ownerSetup || ownerSetup.step !== "setup" || !ownerSetup.secret) throw new Error("group owner factor setup did not start");
  const ownerWait = decodeURIComponent(ownerSetup.cookie.match(/mavren-wait=([^;]+)/)?.[1] ?? "");
  const ownerFinished = await door.finishSignIn(ownerWait, totp(ownerSetup.secret));
  assert.ok(!("error" in ownerFinished));

  const ceoSetup = await door.beginSignIn("ceo", CEO_CODE, "ceo-phone", started.companyId);
  if ("error" in ceoSetup || ceoSetup.step !== "setup" || !ceoSetup.secret) throw new Error("CEO factor setup did not start");
  const ceoWait = decodeURIComponent(ceoSetup.cookie.match(/mavren-wait=([^;]+)/)?.[1] ?? "");
  const ceoFinished = await door.finishSignIn(ceoWait, totp(ceoSetup.secret));
  assert.ok(!("error" in ceoFinished));

  const ceoRequest = req(await door.issueSeat("ceo", started.companyId));
  const ownerCodeForCeo = await door.confirmCompanyOwnerPhone(ceoRequest, totp(ownerSetup.secret));
  assert.ok("error" in ownerCodeForCeo, "the group owner's factor cannot stand in for the subsidiary CEO's factor");
  assert.deepEqual(await door.confirmCompanyOwnerPhone(ceoRequest, totp(ceoSetup.secret)), { ok: true });

  const groupOwnerRequest = req(await door.issueSeat("owner"));
  assert.deepEqual(await door.confirmCompanyOwnerPhone(groupOwnerRequest, totp(ownerSetup.secret)), { ok: true });
});

test("when the install owner opens a company, that company's own audit trail records it, and opening it again changes nothing", async () => {
  const { door, started } = await startCompany("Marina Freight Ltd");
  const trail = async () => (await import("./door.server")).readLedger(started.companyId).then((ledger) => ledger.audit);
  const visits = (items: { text: string }[]) => items.filter((item) => item.text === "The install owner opened this company's books.").length;
  assert.ok(!("error" in await door.openCompany("home", "owner")));
  assert.equal(visits(await trail()), 0, "opening the owner's own home book writes nothing in the company");
  assert.ok(!("error" in await door.openCompany(started.companyId, "owner")));
  assert.equal(visits(await trail()), 1, "the company's trail has the visit");
  assert.ok(!("error" in await door.openCompany(started.companyId, "owner")));
  assert.equal(visits(await trail()), 1, "asking to open the company that is already open adds no second line");
  const { trailBroken } = await import("./chain");
  assert.equal(trailBroken(await trail()), false, "the trail is still one unbroken chain");
});
