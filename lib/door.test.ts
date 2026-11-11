import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

process.env.MAVREN_SESSION_SECRET = "t".repeat(40);

function forge(secret: string, id: string, ms: number): string {
  const body = Buffer.from(JSON.stringify({ id, exp: Date.now() + ms })).toString("base64url");
  const sig = createHmac("sha256", secret).update(`seat.${body}`).digest("base64url");
  return `${body}.${sig}`;
}

test("a cookie made by the app opens, and the same cookie with one changed byte does not", async () => {
  const { seal, openSeal } = await import("./door.server");
  const token = seal("owner");
  assert.equal(openSeal(token)?.id, "owner");
  const flipped = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  assert.equal(openSeal(flipped), null);
});

test("an owner cookie signed with the old sample secret is refused", async () => {
  const { openSeal } = await import("./door.server");
  const old = forge("mavren-sample-door-change-before-a-company", "owner", 60_000);
  assert.equal(openSeal(old), null);
});

test("an owner cookie signed with a guessed secret is refused, and an expired one too", async () => {
  const { openSeal } = await import("./door.server");
  assert.equal(openSeal(forge("guess", "owner", 60_000)), null);
  assert.equal(openSeal(forge("t".repeat(40), "owner", -1000)), null);
});
