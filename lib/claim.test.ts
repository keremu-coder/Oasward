import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Keep every data file this test writes out of the project folder.
process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-claim-")));
const env = process.env as Record<string, string | undefined>;
env.MAVREN_SESSION_SECRET = "c".repeat(40);
env.MAVREN_STORE = "file"; // production must name its store; these tests use local files
const KEY = "k".repeat(40);

test("in production nobody can claim the owner seat when the server has no setup key", async () => {
  env.NODE_ENV = "production";
  delete env.MAVREN_SETUP_TOKEN;
  const { claimOwner, doorState } = await import("./door.server");
  const result = await claimOwner("1234", "anything");
  assert.ok("error" in result && /no setup key/.test(result.error));
  assert.equal((await doorState()).needsOwnerCode, true, "nothing was claimed");
});

test("a wrong setup key claims nothing, and repeated wrong keys are locked", async () => {
  env.NODE_ENV = "production";
  env.MAVREN_SETUP_TOKEN = KEY;
  const { claimOwner, doorState } = await import("./door.server");
  for (let i = 0; i < 5; i++) {
    const miss = await claimOwner("1234", "guess");
    assert.ok("error" in miss && !miss.locked, `try ${i + 1}`);
  }
  const locked = await claimOwner("1234", KEY);
  assert.ok("error" in locked && locked.locked === true, "even the right key waits while locked");
  assert.equal((await doorState()).needsOwnerCode, true, "nothing was claimed");
});
