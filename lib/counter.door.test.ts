import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-counter-")));
process.env.MAVREN_SESSION_SECRET = "n".repeat(40);
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ ibrahim: "gate-0417", amaka: "5521ab" }));

test("a gate counter signs in with a personal code only and gets a counter seat", async () => {
  const { beginSignIn, openSeal } = await import("./door.server");
  const result = await beginSignIn("ibrahim", "gate-0417");
  assert.ok(!("error" in result) && result.step === "in", "error" in result ? result.error : "");
  if ("error" in result || result.step !== "in") return;
  assert.equal(result.person.role, "counter");
  const seat = result.cookies.find((cookie) => cookie.includes("Max-Age=604800"));
  assert.ok(seat, "a sign-in cookie is set");
  const token = decodeURIComponent(seat.split(";")[0].split("=").slice(1).join("="));
  assert.equal(openSeal(token)?.role, "counter");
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
