import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-counter-")));
process.env.MAVREN_SESSION_SECRET = "n".repeat(40);
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ ibrahim: "gate-0417", amaka: "5521ab" }));

test("a gate counter needs the six numbers, not the code alone", async () => {
  const { beginSignIn } = await import("./door.server");
  const result = await beginSignIn("ibrahim", "gate-0417");
  assert.ok(!("error" in result) && result.step === "setup", "error" in result ? result.error : "");
  if ("error" in result || result.step !== "setup") return;
  assert.ok(result.secret && result.secret.length > 8);
  assert.match(result.cookie, /mavren-wait/);
  assert.equal(result.cookie.includes("Max-Age=604800"), false);
});

test("a sign-in alone cannot change where alerts go", async () => {
  const { confirmOwnerPhone } = await import("./door.server");
  const refused = await confirmOwnerPhone("000000");
  assert.match("error" in refused ? refused.error : "", /six numbers/);
});

test("an officer still has to go on to the phone step", async () => {
  const { beginSignIn } = await import("./door.server");
  const result = await beginSignIn("amaka", "5521ab");
  assert.ok(!("error" in result) && result.step !== "in");
});

test("a wrong counter code is refused and locked like any other", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 5; i++) assert.ok("error" in (await beginSignIn("fatima", "nope-nope")));
  const locked = await beginSignIn("fatima", "nope-nope");
  assert.ok("error" in locked);
});
