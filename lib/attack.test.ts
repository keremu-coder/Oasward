import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-attack-")));
process.env.MAVREN_SESSION_SECRET = "a".repeat(40);
process.env.OASWARD_LICENSED = "yes";
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ amaka: "5521" }));

test("the open page does not name the company, a new address does not reset the lock, and a private alert address is never called", async () => {
  const { addCompany, beginSignIn, doorState } = await import("./door.server");
  const { pushHostOk } = await import("./alert");
  const { sendPush } = await import("./alert.server");
  const added = await addCompany("Harbour Private Ltd");
  assert.equal("ok" in added, true);
  const quiet = await doorState(false);
  const dumped = JSON.stringify(quiet);
  assert.equal(dumped.includes("Harbour"), false);
  assert.equal(dumped.includes("Private"), false);
  assert.ok(quiet.companies.some((item) => item.name.startsWith("Company")));
  assert.equal(pushHostOk("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(pushHostOk("https://web.push.apple.com/some-phone"), true);
  assert.equal(pushHostOk("http://fcm.googleapis.com/fcm/send"), false);
  let called = false;
  const sent = await sendPush("https://169.254.169.254/latest", "not-a-key", "raw", async () => {
    called = true;
    return new Response(null, { status: 200 });
  });
  assert.equal(sent, "fail");
  assert.equal(called, false);
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => beginSignIn("amaka", "0000", `net-${i}`)));
  assert.ok(results.filter((item) => "error" in item && item.locked).length >= 1);
  const right = await beginSignIn("amaka", "5521", "another-net");
  assert.ok("error" in right && right.locked === true);
});
