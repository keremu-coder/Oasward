import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-face-")));
process.env.MAVREN_SESSION_SECRET = "f".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

function cookieOf(setCookie: string): string {
  return setCookie.split(";")[0];
}

test("Skip works straight after the six numbers, without a face attempt first", async () => {
  const { claimOwner, faceCheck, finishSignIn } = await import("./door.server");
  const claimed = await claimOwner("yard-gate-19", "");
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  const token = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const finished = await finishSignIn(token, totp(claimed.secret));
  assert.ok(!("error" in finished) && "step" in finished && finished.step === "face-setup");
  if ("error" in finished || !("step" in finished)) return;

  const request = new Request("http://127.0.0.1/api/enter/face", { headers: { cookie: cookieOf(finished.cookies[0]) } });
  const skipped = await faceCheck(request, {} as never, false, true);
  assert.ok(!("error" in skipped), "skip should let the owner in");

  // A real face answer still needs a challenge, so it cannot ride on the same pass.
  const real = await faceCheck(request, {} as never, false, false);
  assert.ok("error" in real && /Start the face check again/.test(real.error));
});
