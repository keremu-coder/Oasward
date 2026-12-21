// After the first device is saved, using up the spare code can fail. The device must stay registered, the owner must be told plainly, the failure must be
// logged and audited without the code, and a setup-key registration must never touch the spare codes. Each case runs on its own owner and data folder.
import assert from "node:assert/strict";
import { test as realTest } from "node:test";
import { freshOwner } from "./spare.testkit";

// Each case runs in its OWN process (the door keeps its data paths from the first import), chosen by SPARE_CASE. See owner.firstkey.spare.test.ts.
const only = process.env.SPARE_CASE ?? "";
const test = (name: string, fn: () => Promise<void>) => { if (name.startsWith(only) && only) realTest(name, fn); };
const NOTICE = /could not be confirmed as used up/;

async function oneCase(label: string, fault: "none" | "conflict-always" | "conflict-twice" | "down", token?: string) {
  const kit = freshOwner(label, token);
  const start = await kit.toFaceSetup();
  kit.faults.fault = fault;
  return { kit, start };
}

test("success: the spare code is removed and there is no notice", async () => {
  const { kit, start } = await oneCase("ok", "none");
  const r = await start.register(start.spare[1]);
  assert.ok(!("error" in r) && !("notice" in r), JSON.stringify(r));
  assert.equal(kit.logs.filter((l) => l.includes("spare_code_not_confirmed")).length, 0);
  kit.restore();
});

test("repeated conflicts (three tries): device stays registered, owner is told to treat the code as used, warning and audit written, no code in either", async () => {
  const { kit, start } = await oneCase("conflict", "conflict-always");
  const code = start.spare[2];
  const r = await start.register(code);
  assert.ok(!("error" in r), `registration must not be reported as failed: ${JSON.stringify(r)}`);
  assert.match((r as { notice?: string }).notice ?? "", NOTICE);
  assert.equal(kit.faults.factorFailures, 3, "three conflict-safe tries were made");
  const warn = kit.logs.find((l) => l.includes("spare_code_not_confirmed"));
  assert.ok(warn?.includes('"reason":"conflict"'));
  const audit = (await start.auditTexts()).join("\n");
  assert.match(audit, /could not be confirmed as used up/);
  assert.ok(!audit.includes(code) && !kit.logs.join("\n").includes(code) && !JSON.stringify(r).includes(code), "the code is in no log, audit text or answer");
  // The device is really there: the door now asks for it.
  const d = await import("./door.server");
  const again = await start.register(start.spare[3]).catch((e: Error) => e);
  assert.ok(again instanceof Error || "error" in again, "no second first-device registration");
  void d;
  kit.restore();
});

test("one conflict then success: retried on fresh data, confirmed, no notice", async () => {
  const { kit, start } = await oneCase("retry", "conflict-twice");
  const r = await start.register(start.spare[4]);
  assert.ok(!("error" in r) && !("notice" in r), `two conflicts are absorbed by the three tries: ${JSON.stringify(r)}`);
  assert.equal(kit.faults.factorFailures, 2);
  kit.restore();
});

test("database failure while removing the code: device stays registered, notice, warning and audit; no exception escapes", async () => {
  const { kit, start } = await oneCase("down", "down");
  const code = start.spare[5];
  const r = await start.register(code);
  assert.ok(!("error" in r), `the device was saved, so registration succeeded: ${JSON.stringify(r)}`);
  assert.match((r as { notice?: string }).notice ?? "", NOTICE);
  assert.ok(kit.logs.some((l) => l.includes('"reason":"failed"')));
  const audit = (await start.auditTexts()).join("\n");
  assert.match(audit, /could not be confirmed as used up/);
  assert.ok(!kit.logs.join("\n").includes(code) && !audit.includes(code));
  kit.restore();
});

test("the spare code is no longer in the factors record: reported, not silent", async () => {
  const { kit, start } = await oneCase("missing", "none");
  const d = await import("./door.server");
  // Used directly: a code that is not (or no longer) in the record.
  const out = await d.useUpSpareCode("NOT-A-CODE-ANY-MORE");
  assert.deepEqual(out, { confirmed: false, reason: "missing" });
  assert.ok(kit.logs.some((l) => l.includes('"reason":"missing"')), "a warning was written");
  assert.match((await start.auditTexts()).join("\n"), /could not be confirmed as used up/, "and an audit entry");
  assert.ok(!kit.logs.join("\n").includes("NOT-A-CODE-ANY-MORE"));
  // A real code is confirmed and removed (second call finds it gone: missing).
  const first = await d.useUpSpareCode(start.spare[6]);
  assert.deepEqual(first, { confirmed: true });
  assert.deepEqual(await d.useUpSpareCode(start.spare[6]), { confirmed: false, reason: "missing" });
  kit.restore();
});

test("setup-key registration never touches the spare codes, even when writes to them would fail", async () => {
  const { kit, start } = await oneCase("token", "down", "tok-" + "t".repeat(30));
  const writesBefore = kit.faults.factorWrites;
  const r = await start.register("tok-" + "t".repeat(30));
  assert.ok(!("error" in r) && !("notice" in r), JSON.stringify(r));
  assert.equal(kit.faults.factorWrites, writesBefore, "no write to the factors record happened");
  assert.equal(kit.faults.factorFailures, 0);
  assert.equal(kit.logs.filter((l) => l.includes("spare_code")).length, 0);
  kit.restore();
});
