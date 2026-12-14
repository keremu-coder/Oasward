import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Two synthetic companies on one install. What happens in one must not lock, end or open anything in the other.
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-tenant-")));
process.env.MAVREN_SESSION_SECRET = "t".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

const asRequest = (token: string | null): Request =>
  new Request("http://127.0.0.1/api/enter/people", { headers: token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : undefined });

test("failed tries in company A do not lock the same seat in company B, and a sign-in in A does not open B", async () => {
  const { addCompany, beginSignIn, giveCode, issueSeat, liveSeat, openCompany, readGroup } = await import("./door.server");
  const owner = asRequest(await issueSeat("owner"));
  assert.ok("ok" in (await giveCode(owner, "amaka", "alpha-code-41")));
  assert.ok("ok" in (await addCompany("Beta Synthetic Ltd")));
  const beta = (await readGroup()).companies[0]?.id ?? "";
  assert.match(beta, /^co-/);
  assert.ok("ok" in (await openCompany(beta, "owner")));
  assert.ok("ok" in (await giveCode(owner, "amaka", "beta-code-77")));
  assert.ok("ok" in (await openCompany("home", "owner")));

  // Hammer company A with wrong codes until it locks.
  let lockedAtHome = false;
  for (let i = 0; i < 12 && !lockedAtHome; i++) {
    const miss = await beginSignIn("amaka", `wrong-${i}-synthetic`, "5.5.5.5", "home");
    lockedAtHome = "locked" in miss && Boolean(miss.locked);
  }
  assert.equal(lockedAtHome, true, "company A locks the seat after repeated misses");

  // The same seat name in B, from the same source, still signs in with B's code.
  const inBeta = await beginSignIn("amaka", "beta-code-77", "5.5.5.5", beta);
  assert.equal("error" in inBeta, false, "B is not locked by A's misses");
  // A's code does not open B, and B's code does not open A.
  assert.equal("error" in (await beginSignIn("amaka", "alpha-code-41", "6.6.6.6", beta)), true);
  assert.equal("error" in (await beginSignIn("amaka", "beta-code-77", "6.6.6.6", "home")), true);

  // A cookie issued for A is a seat in A only.
  const atHome = await liveSeat(await issueSeat("amaka", "home"));
  const atBeta = await liveSeat(await issueSeat("amaka", beta));
  assert.equal(atHome?.company, "home");
  assert.equal(atBeta?.company, beta);
});

test("changing a code in company B ends B's sign-ins only; the same seat in A stays signed in", async () => {
  const { giveCode, issueSeat, liveSeat, openCompany, readGroup } = await import("./door.server");
  const owner = asRequest(await issueSeat("owner"));
  const beta = (await readGroup()).companies[0]?.id ?? "";
  const home = await issueSeat("amaka", "home");
  const there = await issueSeat("amaka", beta);
  assert.ok(await liveSeat(home) && await liveSeat(there));
  assert.ok("ok" in (await openCompany(beta, "owner")));
  assert.ok("ok" in (await giveCode(owner, "amaka", "beta-code-88")));
  assert.ok("ok" in (await openCompany("home", "owner")));
  assert.equal(await liveSeat(there), null, "B's old sign-in ended");
  assert.ok(await liveSeat(home), "A's sign-in for the same seat name is untouched");
});
