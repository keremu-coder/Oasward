import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-claim2-")));
const env = process.env as Record<string, string | undefined>;
env.MAVREN_SESSION_SECRET = "c".repeat(40);
env.MAVREN_STORE = "file";
env.NODE_ENV = "production";
const KEY = "k".repeat(40);
env.MAVREN_SETUP_TOKEN = KEY;

test("the right setup key claims the seat once, and a second claim is refused", async () => {
  const { claimOwner, doorState } = await import("./door.server");
  const weak = await claimOwner("1234", KEY);
  assert.ok("error" in weak && /at least 8/.test(weak.error), "a weak owner code is refused before anything is claimed");
  assert.equal((await doorState()).needsOwnerCode, true);
  const first = await claimOwner("owner-code", ` ${KEY} `);
  assert.ok(!("error" in first), "error" in first ? first.error : "");
  assert.equal((await doorState()).needsOwnerCode, false);
  const { readLedger } = await import("./door.server");
  assert.match((await readLedger()).audit[0].text, /owner seat was claimed/, "the claim is in the audit trail");
  const second = await claimOwner("other-code", KEY);
  assert.ok("error" in second && /already/.test(second.error));
});
