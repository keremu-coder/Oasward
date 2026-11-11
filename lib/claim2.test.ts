import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-claim2-")));
const env = process.env as Record<string, string | undefined>;
env.MAVREN_SESSION_SECRET = "c".repeat(40);
env.NODE_ENV = "production";
const KEY = "k".repeat(40);
env.MAVREN_SETUP_TOKEN = KEY;

test("the right setup key claims the seat once, and a second claim is refused", async () => {
  const { claimOwner, doorState } = await import("./door.server");
  const first = await claimOwner("owner-code", ` ${KEY} `);
  assert.ok(!("error" in first), "error" in first ? first.error : "");
  assert.equal((await doorState()).needsOwnerCode, false);
  const second = await claimOwner("other-code", KEY);
  assert.ok("error" in second && /already/.test(second.error));
});
