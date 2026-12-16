import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-notify-")));
process.env.MAVREN_SESSION_SECRET = "n".repeat(40);
delete process.env.MAVREN_STORE;

type Call = { url: string; body: string; auth: string };
function recorder(status: number) {
  const calls: Call[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? ""), auth: String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "") });
    return new Response("{}", { status });
  }) as typeof fetch;
  return { calls, fake };
}

// DELIVERY TO THE PROVIDER. These tests prove the message is handed to the mail and text services with the right words and the right
// address, and that a refusal is reported. They do not prove that a phone buzzed or an inbox received it.
test("a recovery message is handed to the mail and text providers, and the report says so", async () => {
  process.env.OASWARD_MAIL_KEY = "re_test_key";
  process.env.OASWARD_ALERT_FROM = "Oasward <alerts@oasward.com>";
  process.env.TERMII_API_KEY = "termii-test";
  process.env.TERMII_SENDER = "Oasward";
  const { writeAlertDoor } = await import("./door.server");
  const { tellOwnerText } = await import("./alert.server");
  await writeAlertDoor({ phones: [], email: "owner@example.com", sms: "2348012345678" } as never);
  const ok = recorder(200);
  const words = "Someone used the owner's recovery key.";
  const report = await tellOwnerText("home", words, ok.fake);
  assert.deepEqual(report, { configured: 2, delivered: 2, channels: ["email", "sms"] });
  const mail = ok.calls.find((call) => call.url.startsWith("https://api.resend.com"))!;
  assert.ok(mail, "the mail provider was called");
  assert.equal(JSON.parse(mail.body).to[0], "owner@example.com");
  assert.equal(JSON.parse(mail.body).text, words);
  const text = ok.calls.find((call) => call.url.includes("termii"))!;
  assert.ok(text, "the text provider was called");
  assert.equal(JSON.parse(text.body).to, "2348012345678");
  assert.equal(JSON.parse(text.body).sms, words);
});

test("a provider that refuses is reported as not delivered, not as sent", async () => {
  const { tellOwnerText } = await import("./alert.server");
  const bad = recorder(500);
  const report = await tellOwnerText("home", "x", bad.fake);
  assert.equal(report.configured, 2);
  assert.equal(report.delivered, 0, "a refused message is not counted as delivered");
  const dead = (async () => { throw new Error("network down"); }) as unknown as typeof fetch;
  assert.equal((await tellOwnerText("home", "x", dead)).delivered, 0);
});

test("no channel set up is reported as nobody reached, and is written to the owner's audit trail", async () => {
  const { writeAlertDoor, noteOwnerNotReached, readLedger } = await import("./door.server");
  const { tellOwnerText } = await import("./alert.server");
  await writeAlertDoor({ phones: [], email: "", sms: "" } as never);
  const report = await tellOwnerText("home", "x", recorder(200).fake);
  assert.deepEqual(report, { configured: 0, delivered: 0, channels: [] });
  await noteOwnerNotReached("no way to reach the owner is set up");
  await noteOwnerNotReached("no way to reach the owner is set up");
  const lines = (await readLedger("home")).audit.filter((item) => item.text.startsWith("The owner could not be told"));
  assert.equal(lines.length, 1, "written once");
  assert.equal(lines[0].tone, "alert");
});
