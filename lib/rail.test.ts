import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { callbackValid, isSimulated, liveConfigured, liveRail, manualRail, railFor, simulatedReference, simulatedRail, type Instruction } from "./rail";

const instruction: Instruction = { tenant: "t1", payment: "p1", amountMinor: 250000000, currency: "NGN", account: "0123456789", bank: "GTBank", accountName: "Hilltop Ltd" };

test("a demo company always uses the simulated bank, a real one a person until a bank is connected", () => {
  assert.equal(railFor(true, { OASWARD_BANK_URL: "https://bank.example", OASWARD_BANK_KEY: "k" }).mode, "simulated");
  assert.equal(railFor(false, {}).mode, "manual");
  assert.equal(railFor(false, { OASWARD_BANK_URL: "https://bank.example" }).mode, "manual");
  assert.equal(railFor(false, { OASWARD_BANK_URL: "https://bank.example", OASWARD_BANK_KEY: "k" }).mode, "live");
  assert.ok(liveConfigured({ OASWARD_BANK_URL: "u", OASWARD_BANK_KEY: "k" }) && !liveConfigured({}));
});

test("the simulated bank makes a SIM- reference, confirms only what was instructed, and refuses a reference it did not make", async () => {
  const sent = await simulatedRail.send(instruction);
  assert.ok(!("error" in sent) && isSimulated(sent.reference) && sent.reference === simulatedReference("t1", "p1"));
  const settled = await simulatedRail.settled(("reference" in sent && sent.reference) as string, instruction);
  assert.deepEqual(settled, { amountMinor: 250000000, account: "0123456789" });
  assert.ok("error" in (await simulatedRail.settled("GTB-1234567", instruction)));
  assert.notEqual(simulatedReference("t1", "p1"), simulatedReference("t1", "p2"));
});

test("with no bank connected nothing is sent or confirmed by Oasward, and the label says it is not bank-verified", async () => {
  assert.ok("error" in (await manualRail.send(instruction)));
  assert.ok("error" in (await manualRail.settled("GTB-1234567", instruction)));
  assert.match(manualRail.label, /not verified by a bank/);
  assert.match(simulatedRail.label, /No real money moves/);
});

test("the live rail sends once with an idempotency key, takes the bank's reference, and confirms only what the bank settled", async () => {
  const calls: { url: string; init: { method: string; body?: string } }[] = [];
  const bank = (reply: (url: string) => { ok: boolean; status: number; body: unknown }) => liveRail({ OASWARD_BANK_URL: "https://bank.example/", OASWARD_BANK_KEY: "secret" }, async (url, init) => {
    calls.push({ url, init });
    const r = reply(url);
    return { ok: r.ok, status: r.status, json: async () => r.body };
  });

  const good = bank((url) => (url.endsWith("/transfers") ? { ok: true, status: 200, body: { reference: "GTB-9988776655" } } : { ok: true, status: 200, body: { status: "completed", amount_minor: 250000000, account_number: "0123456789" } }));
  assert.deepEqual(await good.send(instruction), { reference: "GTB-9988776655" });
  assert.equal(calls[0].url, "https://bank.example/transfers");
  assert.equal(JSON.parse(calls[0].init.body ?? "{}").idempotency_key, "p1");
  assert.deepEqual(await good.settled("GTB-9988776655", instruction), { amountMinor: 250000000, account: "0123456789" });

  assert.ok("error" in (await bank(() => ({ ok: false, status: 500, body: {} })).send(instruction)), "a refusal sends nothing");
  assert.ok("error" in (await bank(() => ({ ok: true, status: 200, body: { reference: "SIM-ABCDEF1234" } })).send(instruction)), "a bank can never hand back a simulated reference");
  assert.ok("error" in (await bank(() => ({ ok: true, status: 200, body: { reference: "x" } })).send(instruction)), "a short reference is refused");
  assert.ok("error" in (await bank(() => ({ ok: true, status: 200, body: { status: "pending", amount_minor: 1, account_number: "0123456789" } })).settled("GTB-1", instruction)), "pending is not paid");
  assert.ok("error" in (await bank(() => ({ ok: true, status: 200, body: { status: "completed", amount_minor: -5, account_number: "0123456789" } })).settled("GTB-1", instruction)), "nonsense figures confirm nothing");
  const down = liveRail({ OASWARD_BANK_URL: "https://bank.example", OASWARD_BANK_KEY: "k" }, async () => { throw new Error("offline"); });
  assert.ok("error" in (await down.send(instruction)) && "error" in (await down.settled("GTB-1", instruction)));
});

test("a bank callback is accepted only with the right signature and a recent time", () => {
  const secret = "shared-secret";
  const now = 1_800_000_000_000;
  const ts = String(Math.floor(now / 1000));
  const body = JSON.stringify({ reference: "GTB-1", status: "completed" });
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  assert.ok(callbackValid(secret, body, sig, ts, now));
  assert.ok(!callbackValid(secret, body + " ", sig, ts, now), "a changed body fails");
  assert.ok(!callbackValid("other", body, sig, ts, now), "the wrong secret fails");
  assert.ok(!callbackValid(secret, body, sig, ts, now + 10 * 60 * 1000), "an old callback fails");
  assert.ok(!callbackValid(secret, body, "", ts, now) && !callbackValid("", body, sig, ts, now));
});
