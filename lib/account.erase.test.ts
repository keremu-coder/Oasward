import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-erase-")));
process.env.MAVREN_SESSION_SECRET = "e".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

function asRequest(token: string | null): Request {
  const headers = token ? { cookie: `mavren-seat=${encodeURIComponent(token)}` } : undefined;
  return new Request("http://127.0.0.1/api/account", { headers });
}

test("deleting a seat removes that sign-in and leaves the payment record", async () => {
  const { beginSignIn, claimOwner, eraseAccount, giveCode, issueSeat, readLedger } = await import("./door.server");
  const ownerCode = "yard-gate-19";
  const claimed = await claimOwner(ownerCode, "");
  assert.equal("error" in claimed, false);

  const gone = await eraseAccount(asRequest(null), "DELETE", false);
  assert.equal("error" in gone && gone.error.includes("Sign in"), true);

  const wrong = await eraseAccount(asRequest(await issueSeat("owner")), "no", false);
  assert.equal("error" in wrong && wrong.status, 400);

  const officer = await giveCode(asRequest(await issueSeat("owner")), "amaka", "gate-44");
  assert.equal("ok" in officer, true);
  const blocked = await eraseAccount(asRequest(await issueSeat("amaka")), "DELETE", true);
  assert.equal("error" in blocked && blocked.status, 403);

  const before = await readLedger();
  const removed = await eraseAccount(asRequest(await issueSeat("owner")), "delete", true);
  assert.equal("ok" in removed, true);
  if (!("ok" in removed)) return;
  assert.match(removed.kept, /payment record stays/);
  assert.match(removed.cookies.join(" "), /Max-Age=0/);

  const again = await beginSignIn("owner", ownerCode);
  assert.equal("error" in again && again.error, "The owner has not given you a code.");
  const after = await readLedger();
  assert.ok(after.audit.length >= before.audit.length);
  assert.match(after.audit[0]?.text ?? "", /record of decisions stays/);
});
