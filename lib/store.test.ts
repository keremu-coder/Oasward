import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FileStore } from "./store";

function folder(): string {
  return mkdtempSync(path.join(tmpdir(), "mavren-store-"));
}

test("a missing record is null, and a record that is stored comes back whole", async () => {
  const dir = folder();
  const store = new FileStore();
  const file = path.join(dir, "data", "ledger.json");
  assert.equal(await store.get(file), null);
  await store.put(file, "v1.first");
  assert.equal(await store.get(file), "v1.first");
  await store.put(file, "v1.second");
  assert.equal(await store.get(file), "v1.second");
});

test("a record that cannot be read is an error, never an empty record", async () => {
  const dir = folder();
  const file = path.join(dir, "codes.json");
  mkdirSync(file);
  await assert.rejects(new FileStore().get(file));
});

test("saving leaves no temporary files behind, even after a failed save", async () => {
  const dir = folder();
  const store = new FileStore();
  const file = path.join(dir, "ledger.json");
  await store.put(file, "v1.ok");
  const blocked = path.join(dir, "blocked");
  mkdirSync(blocked);
  await assert.rejects(store.put(blocked, "v1.nope"));
  assert.deepEqual(readdirSync(dir).sort(), ["blocked", "ledger.json"]);
});

test("saves at the same time end as one whole value, never a mix of two", async () => {
  const dir = folder();
  const store = new FileStore();
  const file = path.join(dir, "ledger.json");
  const a = "A".repeat(2_000_000);
  const b = "B".repeat(1_500_000);
  await Promise.all([store.put(file, a), store.put(file, b), store.put(file, a), store.put(file, b)]);
  const body = readFileSync(file, "utf8");
  assert.ok(body === a || body === b, "the file holds exactly one of the values");
});
