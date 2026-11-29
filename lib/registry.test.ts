import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-registry-")));
process.env.MAVREN_SESSION_SECRET = "g".repeat(40);
process.env.OASWARD_LICENSED = "yes";
delete process.env.OASWARD_REGISTRY;
delete process.env.MAVREN_STORE;
mkdirSync("data", { recursive: true });
const OWNER_CODE = "yard-gate-19";
writeFileSync("data/codes.json", JSON.stringify({ owner: OWNER_CODE, amaka: "5521" }));

const DAY = 24 * 60 * 60 * 1000;
const PHONE = "0803 123 4567";
const INVITE = /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){2}$/;

async function as(id: "owner" | "amaka"): Promise<Request> {
  const { issueSeat } = await import("./door.server");
  const token = await issueSeat(id);
  return new Request("http://127.0.0.1/api/registry", { headers: { cookie: `mavren-seat=${encodeURIComponent(token)}` } });
}

const NOBODY = () => new Request("http://127.0.0.1/api/registry");

async function invite(company: string, contact = PHONE, now = Date.now()): Promise<{ id: string; code: string }> {
  const { makeInvite } = await import("./door.server");
  const made = await makeInvite(await as("owner"), { company, ceoName: "Ngozi Eze", contact }, now);
  assert.ok(!("error" in made), "error" in made ? made.error : "");
  if ("error" in made) throw new Error(made.error);
  return made;
}

function form(code: string, company: string, extra: Record<string, unknown> = {}) {
  return { code, company, ceoName: "Ngozi Eze", contact: PHONE, rc: "RC 1234567", ...extra };
}

async function rowOf(id: string) {
  const { registryView } = await import("./door.server");
  const view = await registryView(await as("owner"));
  assert.ok(!("error" in view));
  if ("error" in view) throw new Error(view.error);
  const row = view.items.find((item) => item.id === id);
  assert.ok(row, "the registration is on the list");
  return row!;
}

test("only the owner can invite, the key is shown once and only a hash is kept", async () => {
  const { makeInvite, registryView } = await import("./door.server");
  assert.ok("error" in (await makeInvite(NOBODY(), { company: "Delta Marine Ltd", ceoName: "Ngozi Eze", contact: PHONE })), "no sign-in, no invitation");
  assert.ok("error" in (await makeInvite(await as("amaka"), { company: "Delta Marine Ltd", ceoName: "Ngozi Eze", contact: PHONE })), "finance cannot invite");
  assert.ok("error" in (await registryView(await as("amaka"))), "finance cannot read the list");
  assert.ok("error" in (await registryView(NOBODY())));

  assert.ok("error" in (await makeInvite(await as("owner"), { company: "Delta Marine Ltd", ceoName: "Ngozi Eze", contact: "not a contact" })), "a contact must be an email or a phone");
  assert.ok("error" in (await makeInvite(await as("owner"), { company: "Bonny Reach Energy", ceoName: "Ngozi Eze", contact: PHONE })), "the practice name is refused");

  const made = await invite("Delta Marine Ltd");
  assert.match(made.code, INVITE);
  const row = await rowOf(made.id);
  assert.equal(row.status, "invited");
  assert.equal(row.contact, "2348031234567", "a Nigerian phone is stored the same way however it was typed");
  assert.ok(!JSON.stringify(row).includes("inviteHash") && !JSON.stringify(row).includes(made.code.replace(/-/g, "")));
  const onDisk = readFileSync(path.join(process.cwd(), "data", "registry.json"), "utf8");
  assert.ok(!onDisk.includes(made.code) && !onDisk.includes(made.code.replace(/-/g, "")), "only a hash is stored");

  assert.ok("error" in (await makeInvite(await as("owner"), { company: "  delta   marine ltd ", ceoName: "Someone Else", contact: "other@example.com" })), "one company cannot be invited twice");
});

test("a wrong key or contact is answered the same way and counted; five wrong tries lock only that address", async () => {
  const { redeemInvite } = await import("./door.server");
  const made = await invite("Harbour Gas Ltd", "ceo@harbourgas.example");
  const good = form(made.code, "Harbour Gas Ltd", { contact: "ceo@harbourgas.example" });

  const wrongKey = await redeemInvite(form("AAAAA-BBBBB-CCCCC", "Harbour Gas Ltd", { contact: "ceo@harbourgas.example" }), "stranger");
  const wrongContact = await redeemInvite({ ...good, contact: "thief@example.com" }, "stranger");
  const garbage = await redeemInvite(form("hello", "Harbour Gas Ltd"), "stranger");
  assert.ok("error" in wrongKey && "error" in wrongContact && "error" in garbage);
  assert.equal((wrongKey as { error: string }).error, (wrongContact as { error: string }).error);
  assert.equal((wrongKey as { error: string }).error, (garbage as { error: string }).error);
  for (let i = 0; i < 2; i++) await redeemInvite(form("AAAAA-BBBBB-CCCCC", "Harbour Gas Ltd"), "stranger");
  const locked = await redeemInvite(good, "stranger");
  assert.ok("error" in locked && locked.locked, "five wrong tries lock that address, even for the right key");

  const asOwnerSide = await redeemInvite({ ...good, company: "Some Other Company" }, "ceo-phone");
  assert.ok("error" in asOwnerSide && /does not match the invitation/.test(asOwnerSide.error), "the company's name must match");
  assert.equal((await rowOf(made.id)).status, "invited", "a mismatch does not use the key up");
  const noRc = await redeemInvite({ ...good, rc: "" }, "ceo-phone");
  assert.ok("error" in noRc && /registration number/.test(noRc.error));
  assert.equal((await rowOf(made.id)).status, "invited");
});

test("the right key, contact, company and registration number make the company pending, once only", async () => {
  const { redeemInvite } = await import("./door.server");
  const made = await invite("Creek Haulage Ltd");
  const done = await redeemInvite(form(made.code.toLowerCase(), "creek haulage ltd"), "ceo-phone");
  assert.ok(!("error" in done), "error" in done ? done.error : "");
  const row = await rowOf(made.id);
  assert.equal(row.status, "pending");
  assert.equal(row.sent?.rc, "RC1234567");
  assert.equal(row.companyId, undefined, "nothing was opened");
  const again = await redeemInvite(form(made.code, "Creek Haulage Ltd"), "ceo-phone");
  assert.ok("error" in again, "the key works once");
  assert.ok(!readFileSync(path.join(process.cwd(), "data", "registry.json"), "utf8").includes(made.code), "the key is not kept after it is used");
});

test("an expired key and a revoked key open nothing", async () => {
  const { decideRegistration, redeemInvite } = await import("./door.server");
  const old = await invite("Old Ltd", PHONE, Date.now() - 30 * DAY);
  const expired = await redeemInvite(form(old.code, "Old Ltd"), "ceo-late");
  assert.ok("error" in expired, "a key older than 14 days is dead");

  const lost = await invite("Lost Key Ltd");
  const revoked = await decideRegistration(await as("owner"), lost.id, "revoke", "", "key was lost");
  assert.ok(!("error" in revoked));
  const used = await redeemInvite(form(lost.code, "Lost Key Ltd"), "ceo-late");
  assert.ok("error" in used, "a revoked key is dead");
  assert.equal((await rowOf(lost.id)).status, "revoked");
});

test("approving needs the owner, the owner code again, and a registration that was used", async () => {
  const { decideRegistration, redeemInvite } = await import("./door.server");
  const unused = await invite("Never Used Ltd");
  const early = await decideRegistration(await as("owner"), unused.id, "approve", OWNER_CODE, "");
  assert.ok("error" in early, "a company that has not registered cannot be approved");

  const made = await invite("Approved Foods Ltd");
  assert.ok(!("error" in (await redeemInvite(form(made.code, "Approved Foods Ltd"), "ceo-phone"))));
  assert.ok("error" in (await decideRegistration(NOBODY(), made.id, "approve", OWNER_CODE, "")), "no sign-in, no approval");
  assert.ok("error" in (await decideRegistration(await as("amaka"), made.id, "approve", OWNER_CODE, "")), "finance cannot approve");
  const wrong = await decideRegistration(await as("owner"), made.id, "approve", "not-the-code-1", "");
  assert.ok("error" in wrong, "a borrowed open phone does not know the owner code");
  assert.equal((await rowOf(made.id)).status, "pending");
  const approved = await decideRegistration(await as("owner"), made.id, "approve", OWNER_CODE, "checked the CAC record and called the CEO");
  assert.ok(!("error" in approved));
  const row = await rowOf(made.id);
  assert.equal(row.status, "approved");
  assert.equal(row.note, "checked the CAC record and called the CEO");

  const bad = await invite("Rejected Ltd");
  await redeemInvite(form(bad.code, "Rejected Ltd"), "ceo-phone");
  assert.ok(!("error" in (await decideRegistration(await as("owner"), bad.id, "reject", "", "could not verify"))));
  assert.equal((await rowOf(bad.id)).status, "rejected");
  assert.ok("error" in (await decideRegistration(await as("owner"), bad.id, "approve", OWNER_CODE, "")), "a rejected registration stays rejected");
});

test("only an approved registration becomes a company, and only once", async () => {
  const { decideRegistration, readGroup, redeemInvite, startRegisteredCompany } = await import("./door.server");
  const made = await invite("Start Me Ltd");
  assert.ok("error" in (await startRegisteredCompany(await as("owner"), made.id)), "an invitation alone is not a company");
  await redeemInvite(form(made.code, "Start Me Ltd"), "ceo-phone");
  assert.ok("error" in (await startRegisteredCompany(await as("owner"), made.id)), "a waiting registration is not a company");
  await decideRegistration(await as("owner"), made.id, "approve", OWNER_CODE, "");
  assert.ok("error" in (await startRegisteredCompany(await as("amaka"), made.id)), "finance cannot start a company");
  const before = await readGroup();
  const started = await startRegisteredCompany(await as("owner"), made.id);
  assert.ok(!("error" in started), "error" in started ? started.error : "");
  const after = await readGroup();
  assert.equal(after.companies.length, before.companies.length + 1);
  assert.ok(after.companies.some((item) => item.name === "Start Me Ltd"));
  const row = await rowOf(made.id);
  assert.equal(row.status, "live");
  assert.match(row.companyId ?? "", /^co-[a-f0-9]{8}$/);
  assert.ok("error" in (await startRegisteredCompany(await as("owner"), made.id)), "a company is started once");
  assert.ok("error" in (await decideRegistration(await as("owner"), made.id, "revoke", "", "")), "a running company is not revoked from the list");
});

test("a typed company name no longer makes a company, even for the owner, unless the server says the registry is open", async () => {
  const { readGroup } = await import("./door.server");
  const { POST } = await import("../app/api/company/route");
  const owner = await as("owner");
  const send = () =>
    new Request("http://localhost/api/company", {
      method: "POST",
      headers: { cookie: owner.headers.get("cookie") ?? "", "content-type": "application/json" },
      body: JSON.stringify({ newCompany: "Typed In Ltd" }),
    });
  const before = await readGroup();
  const refused = await POST(send());
  assert.equal(refused.status, 403);
  assert.match(((await refused.json()) as { error: string }).error, /approved registration/);
  assert.equal((await readGroup()).companies.length, before.companies.length);

  process.env.OASWARD_REGISTRY = "open";
  const open = await POST(send());
  delete process.env.OASWARD_REGISTRY;
  assert.equal(open.status, 200, "practice and test installs can still type a name");
  assert.equal((await readGroup()).companies.length, before.companies.length + 1);
});

test("the public register route needs no sign-in but opens nothing without the right key, and the list route needs the owner", async () => {
  const register = await import("../app/api/register/route");
  const list = await import("../app/api/registry/route");
  const wrong = await register.POST(
    new Request("http://localhost/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form("AAAAA-BBBBB-CCCCC", "Nobody Ltd")),
    }),
  );
  assert.equal(wrong.status, 400);
  assert.equal((await list.GET(NOBODY())).status, 403);
  assert.equal((await list.GET(await as("amaka"))).status, 403);
  assert.equal((await list.GET(await as("owner"))).status, 200);
});
