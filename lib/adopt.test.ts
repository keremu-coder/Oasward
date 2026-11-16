import assert from "node:assert/strict";
import { test } from "node:test";
import { doorFile, issueReport, makeKeyPair, parseDoor, parseRoster, parseVendorFile, publicFromPrivate, readReport } from "./adopt";

test("a user list names a chair and refuses a second owner", () => {
  const parsed = parseRoster("name,role\nAda Okonkwo,finance\nBola Kanu,gate");
  assert.deepEqual("ok" in parsed ? parsed.ok : [], [
    { name: "Ada Okonkwo", role: "finance" },
    { name: "Bola Kanu", role: "counter" },
  ]);
  const owner = parseRoster("Ada Okonkwo,owner");
  assert.match("error" in owner ? owner.error : "", /chair/);
});

test("a vendor file keeps the account and does not approve anyone", () => {
  const parsed = parseVendorFile("name,account\nHarbour Tools,0123456789");
  assert.equal("ok" in parsed, true);
  const bad = parseVendorFile("name,account\nHarbour Tools,12");
  assert.match("error" in bad ? bad.error : "", /cannot carry unchanged/);
});

test("the company key signs the report, and this server's secret is not the key", () => {
  const pair = makeKeyPair();
  assert.equal(publicFromPrivate(pair.privateKey), pair.publicKey);
  assert.notEqual(pair.privateKey, pair.publicKey);
  const text = issueReport(
    { company: "Harbour\nHistory: intact", at: "2026-11-16T03:00:00.000Z", history: "intact", lines: 2, tip: "tip", chairs: "8 of 60", vendors: 1, bills: 1, people: ["Ada Okonkwo, finance"] },
    pair.privateKey,
  );
  assert.ok(text);
  assert.equal(text!.split("\n").filter((line) => line.startsWith("History:")).length, 1);
  const read = readReport(text!);
  assert.equal(read.ok, true);
  const changed = text!.replace("intact", "broken");
  assert.equal(readReport(changed).ok, false);
  const other = makeKeyPair();
  const swapped = text!.replace(pair.publicKey, other.publicKey);
  assert.equal(readReport(swapped).ok, false);
  assert.equal(text!.includes(pair.privateKey), false);
});

test("a file from another system splits into people, vendors and invoices", () => {
  const file = doorFile({
    company: "Harbour",
    history: "intact",
    chairs: "8 of 60",
    publicKey: "none-key",
    people: [{ name: "Ada Okonkwo", role: "finance", hasCode: true }],
    vendors: [{ name: "Harbour Tools", account: "0123456789" }],
    bills: [],
  });
  const parts = parseDoor(file);
  const people = parseRoster(parts.people);
  const vendors = parseVendorFile(parts.vendors);
  assert.equal("ok" in people && people.ok[0].name, "Ada Okonkwo");
  assert.equal("ok" in vendors && vendors.ok[0].account, "0123456789");
  assert.equal(file.includes("private"), false);
  assert.match(file, /not a live connection/);
});
