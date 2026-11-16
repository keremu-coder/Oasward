import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Keep every data file this test writes out of the project folder.
process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-guard-")));
process.env.MAVREN_SESSION_SECRET = "g".repeat(40);
mkdirSync("data", { recursive: true });
writeFileSync(
  "data/codes.json",
  JSON.stringify({ amaka: "5521", chinedu: "7730", tunde: "6614" }),
);

test("five wrong codes lock that person, even for the right code, and nobody else", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 5; i++) {
    const miss = await beginSignIn("amaka", "0000");
    assert.ok("error" in miss && !miss.locked, `try ${i + 1} should be an ordinary miss`);
  }
  const locked = await beginSignIn("amaka", "5521");
  assert.ok("error" in locked && locked.locked === true, "the right code must wait while locked");
  const other = await beginSignIn("chinedu", "7730");
  assert.ok(!("error" in other), "another person must not be affected");
});

test("a right code clears the count, so earlier misses do not add up", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 4; i++) await beginSignIn("tunde", "0000");
  const ok = await beginSignIn("tunde", "6614");
  assert.ok(!("error" in ok), "the right code works before the limit");
  for (let i = 0; i < 4; i++) {
    const miss = await beginSignIn("tunde", "0000");
    assert.ok("error" in miss && !miss.locked, "the count started again");
  }
});

test("a stranger locking one place does not lock the owner out of another", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 6; i++) await beginSignIn("chinedu", "0000", "stranger");
  const ownerPhone = await beginSignIn("chinedu", "7730", "phone");
  assert.ok(!("error" in ownerPhone), "error" in ownerPhone ? ownerPhone.error : "");
});

test("an unknown name is refused without being recorded", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 8; i++) {
    const miss = await beginSignIn("nobody", "0000");
    assert.ok("error" in miss && !miss.locked);
  }
});
