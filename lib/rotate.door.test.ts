import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newDataKey } from "./vault";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-rotate-")));
process.env.MAVREN_SESSION_SECRET = "r".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
delete process.env.MAVREN_DATA_KEY_FILE;

const keyA = newDataKey().toString("base64url");
const keyB = newDataKey().toString("base64url");

test("rotating the master key never locks records, and company keys can be switched on and off", async () => {
  process.env.MAVREN_DATA_KEY = keyA;
  delete process.env.MAVREN_COMPANY_KEYS;
  const door = await import("./door.server");
  const claimed = await door.claimOwner("yard-gate-19", "");
  assert.equal("error" in claimed, false);
  const ledger = await door.readLedger();
  await door.writeLedger(ledger);
  const ledgerFile = path.join("data", "ledger.json");
  assert.equal(readFileSync(ledgerFile, "utf8").startsWith("v1."), true);

  // Rotate: new key is current, the old one is kept for reading.
  process.env.MAVREN_DATA_KEY = keyB;
  process.env.MAVREN_DATA_KEY_PREVIOUS = `${keyA}`;
  const again = await door.readLedger();
  assert.equal(again.audit.length, ledger.audit.length);

  // Without the old key the old records stay shut. Nothing is replaced.
  process.env.MAVREN_DATA_KEY_PREVIOUS = "not-a-key";
  await assert.rejects(door.readLedger(), /does not open/);
  process.env.MAVREN_DATA_KEY_PREVIOUS = keyA;

  // Company keys on: the next write is sealed v2 under the new key, and it reads back.
  process.env.MAVREN_COMPANY_KEYS = "on";
  await door.writeLedger(again);
  assert.equal(readFileSync(ledgerFile, "utf8").startsWith("v2."), true);
  assert.equal((await door.readLedger()).audit.length, again.audit.length);

  // Switched off again, v2 records still open, so a switch-off or a rollback of the setting loses nothing.
  delete process.env.MAVREN_COMPANY_KEYS;
  assert.equal((await door.readLedger()).audit.length, again.audit.length);

  // A record sealed for one company, pasted over another file, is refused.
  process.env.MAVREN_COMPANY_KEYS = "on";
  const added = await door.addCompany("Rotation Test Ltd");
  assert.equal("ok" in added, true);
  const group = await door.readGroup();
  const id = group.companies[0].id;
  const book = readFileSync(path.join("data", `book-${id}.json`), "utf8");
  assert.equal(book.startsWith("v2."), true);
  // The company's own book opens as itself, and the same bytes laid over the home record are refused.
  assert.equal((await door.readLedger(id)).audit.length > 0, true);
  writeFileSync(ledgerFile, book);
  await assert.rejects(door.readLedger("home"), /another company/);
});
