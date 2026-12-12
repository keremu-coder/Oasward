import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-seats-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

function asRequest(token: string | null): Request {
  const headers = token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : undefined;
  return new Request("http://127.0.0.1/api/enter/people", { headers });
}

test("the owner can add people past the seven chairs, and a removed sign-in stops", async () => {
  const { addSeat, beginSignIn, claimOwner, doorState, dropSeat, giveCode, issueSeat, liveSeat, readCompany, writeCompany } = await import("./door.server");
  const { isCounter, isOfficer } = await import("./ledger");

  const claimed = await claimOwner("yard-gate-19", "");
  assert.equal("error" in claimed, false);
  const owner = asRequest(await issueSeat("owner"));

  const stranger = await addSeat(asRequest(null), "Ada Okonkwo", "finance");
  assert.equal("error" in stranger, true);

  const second = await addSeat(owner, "Second Owner", "chairman");
  assert.match("error" in second ? second.error : "", /one owner/i);

  const blank = await addSeat(owner, " ", "finance");
  assert.match("error" in blank ? blank.error : "", /name/i);

  const kept = await dropSeat(owner, "amaka");
  assert.match("error" in kept ? kept.error : "", /opened with the company/);

  await writeCompany({
    name: "Harbour and Sons",
    seats: { amaka: "Ngozi Ade", chinedu: "Tari John", ibrahim: "Sani Bello" },
    vendors: [],
    payments: [],
    live: true,
  });
  const same = await addSeat(owner, "Ngozi Ade", "site");
  assert.match("error" in same ? same.error : "", /already on a chair/);

  const added = await addSeat(owner, "Ada Okonkwo", "finance");
  assert.equal("ok" in added, true);
  if (!("ok" in added)) return;
  assert.equal(added.door, "Finance 2");

  const again = await addSeat(owner, "ada okonkwo", "procurement");
  assert.match("error" in again ? again.error : "", /already on a chair/);

  await giveCode(asRequest(await issueSeat("owner")), "amaka", "gate-44");
  const officer = await addSeat(asRequest(await issueSeat("amaka")), "Bola Kanu", "counter");
  assert.match("error" in officer ? officer.error : "", /Only the owner/);

  const gate = await addSeat(owner, "Bola Kanu", "counter");
  assert.equal("ok" in gate, true);
  if (!("ok" in gate)) return;
  assert.equal(gate.door, "Gate 3");

  await readCompany();
  assert.equal(isOfficer("Ada Okonkwo"), true);
  assert.equal(isOfficer("Ngozi Ade"), true);
  assert.equal(isCounter("Bola Kanu"), true);
  assert.equal(isCounter("Sani Bello"), true);

  const coded = await giveCode(owner, added.person.id, "ada-991");
  assert.equal("ok" in coded, true);
  const begun = await beginSignIn(added.person.id, "ada-991");
  assert.equal("step" in begun && begun.step, "setup");

  const gateIn = await giveCode(owner, gate.person.id, "bola-17");
  assert.equal("ok" in gateIn, true);
  const counted = await beginSignIn(gate.person.id, "bola-17");
  assert.equal("step" in counted && counted.step, "setup");

  const token = await issueSeat(added.person.id);
  const seat = await liveSeat(token);
  assert.equal(seat?.name, "Ada Okonkwo");
  assert.equal(seat?.role, "finance");

  const quiet = await doorState(false);
  assert.equal(quiet.people.some((item) => item.name === "Ada Okonkwo"), false);
  assert.equal(quiet.people.some((item) => item.id === added.person.id && item.name === "Finance 2"), true);
  assert.equal(quiet.people.filter((item) => !item.added).length, 7);

  const shown = await doorState(true);
  assert.equal(shown.people.some((item) => item.added && item.name === "Ada Okonkwo" && item.role === "finance"), true);

  const dropped = await dropSeat(owner, added.person.id);
  assert.equal("ok" in dropped, true);
  assert.equal(await liveSeat(token), null);
  const gone = await beginSignIn(added.person.id, "ada-991");
  assert.equal("error" in gone, true);
  await readCompany();
  assert.equal(isOfficer("Ada Okonkwo"), false);
  assert.equal(isCounter("Bola Kanu"), true);
});

test("included chairs stop at the licence, and raising the licence allows the next person", async () => {
  const { addSeat, doorState, issueSeat } = await import("./door.server");
  const owner = asRequest(await issueSeat("owner"));
  const before = await doorState(true);
  process.env.MAVREN_SEAT_CAP = String(before.seats.used);
  const refused = await addSeat(owner, "Kemi Adeyemi", "site");
  assert.match("error" in refused ? refused.error : "", new RegExp(`${before.seats.used} chairs are included`));
  assert.match("error" in refused ? refused.error : "", /licence/);
  process.env.MAVREN_SEAT_CAP = String(before.seats.used + 1);
  const allowed = await addSeat(owner, "Kemi Adeyemi", "site");
  assert.equal("ok" in allowed, true);
  const after = await doorState(true);
  assert.equal(after.seats.used, before.seats.used + 1);
  assert.equal(after.seats.included, before.seats.used + 1);
  delete process.env.MAVREN_SEAT_CAP;
});

test("a code and an added person belong to one company and do not open another", async () => {
  const { addCompany, addSeat, beginSignIn, doorState, giveCode, issueSeat, liveSeat, openCompany, readGroup } = await import("./door.server");
  const owner = asRequest(await issueSeat("owner"));
  const coded = await giveCode(owner, "amaka", "home-44");
  assert.equal("ok" in coded, true);
  const atHome = await beginSignIn("amaka", "home-44", "here", "home");
  assert.equal("error" in atHome, false);

  const added = await addCompany("Harbour Two");
  assert.equal("ok" in added, true);
  const group = await readGroup();
  const other = group.companies[0]?.id ?? "";
  assert.match(other, /^co-/);

  const crossed = await beginSignIn("amaka", "home-44", "here", other);
  assert.equal("error" in crossed ? crossed.error : "", "That person and code do not match.");
  const stillHome = await beginSignIn("amaka", "home-44", "here", "home");
  assert.equal("error" in stillHome, false);

  const person = await addSeat(owner, "Zainab Bello", "finance");
  assert.equal("ok" in person, true);
  if (!("ok" in person)) return;
  const there = await doorState(true, other);
  const here = await doorState(true, "home");
  assert.equal(there.people.some((item) => item.name === "Zainab Bello"), true);
  assert.equal(here.people.some((item) => item.name === "Zainab Bello"), false);
  assert.equal(there.companyId, other);

  const refused = await openCompany("home", person.person.id);
  assert.match("error" in refused ? refused.error : "", /Only the owner/);

  const given = await giveCode(owner, person.person.id, "zainab-19");
  assert.equal("ok" in given, true);
  const token = await issueSeat(person.person.id, other);
  const seat = await liveSeat(token);
  assert.equal(seat?.company, other);
  assert.equal(seat?.name, "Zainab Bello");
  const ownerStill = await beginSignIn("owner", "yard-gate-19", "here", other);
  assert.equal("error" in ownerStill, false);
});
