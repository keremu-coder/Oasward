import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-storedoor-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
mkdirSync(path.join("data", "codes.json"), { recursive: true });

test("when the code record cannot be read the door stops, it does not look unclaimed", async () => {
  const { doorState } = await import("./door.server");
  await assert.rejects(doorState());
});
