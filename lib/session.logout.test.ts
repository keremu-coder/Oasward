import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Stage A of the remediation directive: a sign-in that was already ended, replaced or expired must not be able to end the newer ones.
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-logout-")));
const SECRET = "l".repeat(40);
process.env.MAVREN_SESSION_SECRET = SECRET;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

const asRequest = (token: string | null): Request =>
  new Request("http://127.0.0.1/api/enter", { headers: token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : undefined });

function forge(payload: Record<string, unknown>, ms: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ms })).toString("base64url");
  return `${body}.${createHmac("sha256", SECRET).update(`seat.${body}`).digest("base64url")}`;
}

test("a normal logout ends that sign-in", async () => {
  const { issueSeat, liveSeat, endSignIn } = await import("./door.server");
  const token = await issueSeat("amaka");
  assert.ok(await liveSeat(token));
  await endSignIn(token);
  assert.equal(await liveSeat(token), null);
});

test("an ended sign-in, sent again and again, cannot end the newer sign-in", async () => {
  const { issueSeat, liveSeat, endSignIn } = await import("./door.server");
  const old = await issueSeat("tunde");
  await endSignIn(old);
  const fresh = await issueSeat("tunde");
  assert.ok(await liveSeat(fresh));
  for (let i = 0; i < 3; i++) await endSignIn(old);
  assert.ok(await liveSeat(fresh), "the newer sign-in must survive every replay");
  assert.equal(await liveSeat(old), null);
});

test("an expired cookie cannot end an active sign-in", async () => {
  const { issueSeat, liveSeat, endSignIn } = await import("./door.server");
  const active = await issueSeat("ibrahim");
  const expired = forge({ id: "ibrahim", v: 0, co: "home" }, -60_000);
  await endSignIn(expired);
  assert.ok(await liveSeat(active), "an expired cookie must do nothing");
});

test("a cookie signed with the wrong secret cannot end anything", async () => {
  const { issueSeat, liveSeat, endSignIn } = await import("./door.server");
  const active = await issueSeat("fatima");
  const body = Buffer.from(JSON.stringify({ id: "fatima", v: 0, co: "home", exp: Date.now() + 60_000 })).toString("base64url");
  const bad = `${body}.${createHmac("sha256", "x".repeat(40)).update(`seat.${body}`).digest("base64url")}`;
  await endSignIn(bad);
  assert.ok(await liveSeat(active));
});

test("concurrent logouts with one cookie end the sign-in once, and a newer sign-in is untouched", async () => {
  const { issueSeat, liveSeat, endSignIn } = await import("./door.server");
  const token = await issueSeat("witness");
  await Promise.all([endSignIn(token), endSignIn(token), endSignIn(token), endSignIn(token)]);
  assert.equal(await liveSeat(token), null);
  const fresh = await issueSeat("witness");
  assert.ok(await liveSeat(fresh), "the count went up once, not four times");
  await Promise.all([endSignIn(token), endSignIn(token)]);
  assert.ok(await liveSeat(fresh));
});

test("after a code change or a removal, the old cookie is dead and cannot end the new sign-in", async () => {
  const { addSeat, claimOwner, dropSeat, endSignIn, giveCode, issueSeat, liveSeat } = await import("./door.server");
  const claimed = await claimOwner("yard-gate-19", "");
  assert.equal("error" in claimed, false);
  const owner = asRequest(await issueSeat("owner"));

  const before = await issueSeat("chinedu");
  assert.ok(await liveSeat(before));
  assert.ok("ok" in (await giveCode(owner, "chinedu", "a synthetic new code 71")));
  assert.equal(await liveSeat(before), null, "the old cookie stops at a code change");
  const after = await issueSeat("chinedu");
  await endSignIn(before);
  assert.ok(await liveSeat(after), "replaying the old cookie must not end the new one");

  const added = await addSeat(owner, "Ada Okonkwo", "finance");
  assert.ok("ok" in added);
  if (!("ok" in added)) return;
  const adaOld = await issueSeat(added.person.id);
  assert.ok(await liveSeat(adaOld));
  assert.ok("ok" in (await dropSeat(owner, added.person.id)));
  assert.equal(await liveSeat(adaOld), null, "a removed person's cookie stops");
  await endSignIn(adaOld);
});

test("ending a sign-in in one company never ends the same seat in another company", async () => {
  const { addCompany, endSignIn, issueSeat, liveSeat, readGroup } = await import("./door.server");
  const added = await addCompany("Harbour Two");
  assert.ok("ok" in added);
  const other = (await readGroup()).companies[0]?.id ?? "";
  assert.match(other, /^co-/);

  const home = await issueSeat("amaka", "home");
  const there = await issueSeat("amaka", other);
  assert.ok(await liveSeat(home));
  assert.ok(await liveSeat(there));
  await endSignIn(there);
  assert.equal(await liveSeat(there), null);
  assert.ok(await liveSeat(home), "the other company's sign-in must survive");

  const homeAgain = await issueSeat("amaka", "home");
  const stranger = forge({ id: "amaka", v: 0, co: "co-deadbeef" }, 60_000);
  await endSignIn(stranger);
  assert.ok(await liveSeat(homeAgain), "a cookie for a company that is not on this door ends nothing");
});
