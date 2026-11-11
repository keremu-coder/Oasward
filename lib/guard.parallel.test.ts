import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-parallel-")));
process.env.MAVREN_SESSION_SECRET = "p".repeat(40);
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ amaka: "5521" }));

test("twenty wrong guesses sent together are counted one by one, not all checked free", async () => {
  const { beginSignIn } = await import("./door.server");
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => beginSignIn("amaka", `000${i}`)));
  const locked = results.filter((r) => "error" in r && r.locked).length;
  const plain = results.filter((r) => "error" in r && !r.locked).length;
  assert.equal(plain, 5, "only five tries are free");
  assert.equal(locked, 15, "the rest hit the lock");
  const right = await beginSignIn("amaka", "5521");
  assert.ok("error" in right && right.locked === true, "the right code waits too");
});
