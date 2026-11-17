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
  JSON.stringify({ amaka: "5521", chinedu: "7730", tunde: "6614", ibrahim: "4407" }),
);

test("five wrong codes lock that person on that address, even for the right code, and nobody else", async () => {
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

test("a stranger's wrong codes lock only his own address, never the person's own phone", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 8; i++) await beginSignIn("chinedu", "0000", "stranger");
  const strangerAgain = await beginSignIn("chinedu", "7730", "stranger");
  assert.ok("error" in strangerAgain && strangerAgain.locked === true, "the stranger's address stays locked, even with the right code");
  const ownPhone = await beginSignIn("chinedu", "7730", "phone");
  assert.ok(!("error" in ownPhone), "the person's own phone must still get in");
});

test("changing address does not buy endless guesses, but a phone that got in before still works", async () => {
  const { beginSignIn } = await import("./door.server");
  const { FREE_TRIES_ALL } = await import("./guard");
  const known = await beginSignIn("ibrahim", "4407", "office");
  assert.ok(!("error" in known), "the office has the right code, so it is remembered");
  for (let i = 0; i < FREE_TRIES_ALL; i++) {
    const miss = await beginSignIn("ibrahim", "0000", `stranger-${i}`);
    assert.ok("error" in miss && !miss.locked, `stranger ${i + 1} is one wrong try`);
  }
  const fresh = await beginSignIn("ibrahim", "4407", "brand-new-address");
  assert.ok("error" in fresh && fresh.locked === true, "after many tries from many addresses, a new address waits");
  const office = await beginSignIn("ibrahim", "4407", "office");
  assert.ok(!("error" in office), "the office got in before, so it still gets in");
});

test("an unknown name is refused without being recorded", async () => {
  const { beginSignIn } = await import("./door.server");
  for (let i = 0; i < 8; i++) {
    const miss = await beginSignIn("nobody", "0000");
    assert.ok("error" in miss && !miss.locked);
  }
});
