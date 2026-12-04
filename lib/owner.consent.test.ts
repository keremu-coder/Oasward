import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-consent-")));
process.env.MAVREN_SESSION_SECRET = "k".repeat(40);
process.env.OASWARD_LICENSED = "yes";
delete process.env.OASWARD_REGISTRY;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_OWNER_CONSENT;
mkdirSync("data", { recursive: true });
const OWNER_CODE = "yard-gate-19";
const CEO_CODE = "ceo-own-secret-55";
writeFileSync("data/codes.json", JSON.stringify({ owner: OWNER_CODE, amaka: "5521" }));

const req = (token: string | null) => new Request("http://127.0.0.1/api/x", { headers: token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : {} });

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
  return { door, started, made };
}

const trail = async (company: string) => (await import("./door.server")).readLedger(company).then((ledger) => ledger.audit.map((item) => item.text));

test("with the setting off, nothing changes for the owner", async () => {
  const { door, started } = await startCompany("Off Setting Ltd");
  assert.equal(door.ownerConsentRequired(), false);
  assert.ok(!("error" in await door.openCompany("home", "owner")));
  assert.ok(!("error" in await door.openCompany(started.companyId, "owner")));
  assert.equal(await door.ownerMayEnter(started.companyId), true);
});

test("with the setting on, the owner cannot open a company until its chief executive allows it, and loses access when it ends", async () => {
  const { door, started } = await startCompany("Consent Marine Ltd");
  const co = started.companyId;
  assert.ok(!("error" in await door.openCompany("home", "owner")));
  process.env.MAVREN_OWNER_CONSENT = "required";
  try {
    const before = await trail(co);
    const refused = await door.openCompany(co, "owner");
    assert.ok("error" in refused, "no permission, no entry");
    assert.deepEqual(await trail(co), before, "a refused visit writes nothing in the company");
    assert.ok(!("error" in await door.openCompany("home", "owner")), "the owner's own home book is never gated");

    const ceo = await door.liveSeat(await door.issueSeat("ceo", co));
    assert.ok(ceo);
    // Only the chief executive can allow it: not the owner, not another seat.
    assert.ok("error" in await door.grantOwnerAccess({ id: "owner", company: co }, 2), "the owner cannot allow themselves");
    assert.ok("error" in await door.grantOwnerAccess({ id: "amaka", company: co }, 2), "another seat cannot allow it");
    assert.ok("error" in await door.grantOwnerAccess({ id: "ceo", company: "home" }, 2), "there is no chief executive of the home book");
    for (const bad of [0, 73, 1.5, -1, "5", null, undefined, Number.NaN]) assert.ok("error" in await door.grantOwnerAccess(ceo!, bad), `hours ${String(bad)} refused`);
    assert.ok("error" in await door.openCompany(co, "owner"), "failed grants gave nothing");

    const granted = await door.grantOwnerAccess(ceo!, 2);
    assert.ok(!("error" in granted));
    assert.ok((await trail(co)).some((text) => text.includes("allowed the install owner to open this company's books for 2 hours")), "the grant is in the company's trail");
    assert.ok(!("error" in await door.openCompany(co, "owner")));
    const inside = await door.liveSeat(await door.issueSeat("owner"));
    assert.equal(inside!.company, co);
    const brief = await door.groupBrief();
    assert.equal(brief.find((row) => row.id === co)!.locked, undefined, "a company that allowed it is shown");

    // Time passes: the permission ends, and the very next request puts the owner back home.
    const real = Date.now;
    Date.now = () => real() + 3 * 3_600_000;
    try {
      assert.equal(await door.ownerMayEnter(co), false);
      const after = await door.liveSeat(await door.issueSeat("owner"));
      assert.equal(after!.company, "home", "the owner is no longer inside");
      assert.equal((await door.readGroup()).open, "home");
      assert.equal((await door.readGroup()).openBy.owner, "home");
      const row = (await door.groupBrief()).find((item) => item.id === co)!;
      assert.equal(row.locked, true);
      assert.deepEqual([row.bills, row.waiting, row.sealed.length, row.live], [0, 0, 0, false], "no figures from a company that has not allowed it");
    } finally { Date.now = real; }
  } finally { delete process.env.MAVREN_OWNER_CONSENT; }
});

test("the chief executive can take the permission back at once, and one company's permission opens no other", async () => {
  const first = await startCompany("Alpha Freight Ltd");
  const second = await startCompany("Beta Freight Ltd");
  const door = first.door;
  process.env.MAVREN_OWNER_CONSENT = "required";
  try {
    const ceoA = await door.liveSeat(await door.issueSeat("ceo", first.started.companyId));
    assert.ok(!("error" in await door.grantOwnerAccess(ceoA!, 24)));
    assert.ok(!("error" in await door.openCompany(first.started.companyId, "owner")));
    assert.ok("error" in await door.openCompany(second.started.companyId, "owner"), "company A's permission does not open company B");

    assert.ok(!("error" in await door.revokeOwnerAccess(ceoA!)));
    assert.equal((await door.liveSeat(await door.issueSeat("owner")))!.company, "home", "taking it back moves the owner out immediately");
    assert.ok("error" in await door.openCompany(first.started.companyId, "owner"));
    assert.ok((await trail(first.started.companyId)).some((text) => text.includes("took back the install owner's access")));
    const { trailBroken } = await import("./chain");
    assert.equal(trailBroken((await door.readLedger(first.started.companyId)).audit), false, "the trail is still one unbroken chain");
    assert.ok("error" in await door.revokeOwnerAccess({ id: "owner", company: first.started.companyId }), "only the chief executive can take it back");
  } finally { delete process.env.MAVREN_OWNER_CONSENT; }
});

 test("required customer consent cannot be bypassed by replacing the CEO code", async () => {
  const { door, started, made } = await startCompany("Identity Boundary Ltd");
  const original = await door.issueSeat("ceo", started.companyId);
  const owner = req(await door.issueSeat("owner"));
  process.env.MAVREN_OWNER_CONSENT = "required";
  try {
    assert.equal(await door.ownerMayEnter(started.companyId), false);
    const reset = await door.resetCeoCode(owner, made.id, OWNER_CODE, "operator-takeover-25");
    assert.ok("error" in reset, "support consent is not authority to replace customer identity");
    assert.ok(await door.liveSeat(original), "the CEO session stays valid");
    assert.ok(!("error" in await door.beginSignIn("ceo", CEO_CODE, "ceo-phone", started.companyId)), "the CEO code is unchanged");
  } finally { delete process.env.MAVREN_OWNER_CONSENT; }
});
