import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleBankCallback, type Deps, type Recorded } from "./bank.callback.server";

const env = { OASWARD_BANK_CALLBACK_SECRET: "s".repeat(32), OASWARD_BANK_PROVIDER: "acme-bank" };
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const good = { event_id: "evt-0000001", provider: "acme-bank", reference: "BNK-000123", status: "completed", amount_minor: 580000000, account_number: "1012345678" };

function call(body: unknown, opts: { secret?: string; ts?: number; sig?: string; raw?: string; headers?: Record<string, string> } = {}) {
  const raw = opts.raw ?? JSON.stringify(body);
  const ts = String(opts.ts ?? NOW / 1000);
  const sig = opts.sig ?? createHmac("sha256", opts.secret ?? env.OASWARD_BANK_CALLBACK_SECRET).update(`${ts}.${raw}`).digest("hex");
  return new Request("http://x/api/bank/callback", { method: "POST", body: raw, headers: { "x-oasward-signature": sig, "x-oasward-timestamp": ts, ...(opts.headers ?? {}) } });
}
function fake(record: Recorded, applied = "confirmed") {
  const calls = { record: 0, apply: 0, args: null as unknown };
  const deps: Deps = { async record(a) { calls.record++; calls.args = a; return record; }, async apply() { calls.apply++; return applied; } };
  return { calls, deps };
}
const code = async (r: Response) => ((await r.json()) as { code: string }).code;

test("a good, signed, recent call is recorded and applied once", async () => {
  const f = fake({ id: "cb1", outcome: "matched", tenant: "t1", payment: "p1" });
  const r = await handleBankCallback(call(good), env, f.deps, NOW);
  assert.equal(r.status, 200); assert.equal(await code(r), "confirmed");
  assert.deepEqual([f.calls.record, f.calls.apply], [1, 1]);
});

test("nothing reaches the database before the signature is good", async () => {
  const cases: [string, Request, number][] = [
    ["no signature", new Request("http://x", { method: "POST", body: JSON.stringify(good) }), 401],
    ["wrong secret", call(good, { secret: "x".repeat(32) }), 401],
    ["tampered body", call(good, { raw: JSON.stringify({ ...good, amount_minor: 1 }), sig: createHmac("sha256", env.OASWARD_BANK_CALLBACK_SECRET).update(`${NOW / 1000}.${JSON.stringify(good)}`).digest("hex") }), 401],
    ["too old", call(good, { ts: NOW / 1000 - 301 }), 401],
    ["from the future", call(good, { ts: NOW / 1000 + 301 }), 401],
    ["garbage timestamp", call(good, { ts: Number.NaN }), 401],
  ];
  for (const [name, request, status] of cases) {
    const f = fake({ outcome: "matched", id: "x", tenant: "t" });
    assert.equal((await handleBankCallback(request, env, f.deps, NOW)).status, status, name);
    assert.deepEqual([f.calls.record, f.calls.apply], [0, 0], `${name} touched the database`);
  }
});

test("the door is shut until a secret and a provider are configured", async () => {
  for (const e of [{}, { OASWARD_BANK_CALLBACK_SECRET: "s".repeat(32) }, { OASWARD_BANK_PROVIDER: "acme-bank" }, { ...env, OASWARD_BANK_CALLBACK_SECRET: "short" }]) {
    const f = fake({ outcome: "matched" });
    assert.equal((await handleBankCallback(call(good), e, f.deps, NOW)).status, 503);
    assert.equal(f.calls.record, 0);
  }
});

test("a validly signed call from another provider is refused", async () => {
  const f = fake({ outcome: "matched" });
  assert.equal((await handleBankCallback(call({ ...good, provider: "evil-bank" }), env, f.deps, NOW)).status, 403);
  assert.equal(f.calls.record, 0);
});

test("a malformed body is refused after the signature", async () => {
  for (const body of [{ ...good, event_id: "x" }, { ...good, reference: "ab" }, { ...good, status: "paid" }, { ...good, amount_minor: -5 }, { ...good, amount_minor: 1.5 }, { ...good, account_number: "12" }, { ...good, amount_minor: null }]) {
    const f = fake({ outcome: "matched" });
    assert.equal((await handleBankCallback(call(body), env, f.deps, NOW)).status, 400, JSON.stringify(body));
    assert.equal(f.calls.record, 0);
  }
  assert.equal((await handleBankCallback(call(null, { raw: "not json" }), env, fake({ outcome: "matched" }).deps, NOW)).status, 400);
  assert.equal((await handleBankCallback(call(null, { raw: "[1,2]" }), env, fake({ outcome: "matched" }).deps, NOW)).status, 400);
});

test("an oversize body is refused unread", async () => {
  const f = fake({ outcome: "matched" });
  assert.equal((await handleBankCallback(call(null, { raw: "x".repeat(20000) }), env, f.deps, NOW)).status, 413);
  assert.equal((await handleBankCallback(call(good, { headers: { "content-length": "99999" } }), env, f.deps, NOW)).status, 413);
  assert.equal(f.calls.record, 0);
});

test("a repeat of a finished event is answered from the record and applies nothing new", async () => {
  const f = fake({ outcome: "confirmed", duplicate: true, tenant: "t1" });
  const r = await handleBankCallback(call(good), env, f.deps, NOW);
  assert.equal(r.status, 200); assert.equal(await code(r), "duplicate_confirmed"); assert.equal(f.calls.apply, 0);
});

test("a repeat whose first attempt never finished is applied now", async () => {
  const f = fake({ id: "cb1", outcome: "matched", duplicate: true, tenant: "t1" }, "confirmed");
  assert.equal(await code(await handleBankCallback(call(good), env, f.deps, NOW)), "duplicate_confirmed"); assert.equal(f.calls.apply, 1);
});

test("unmatched asks for a retry; ambiguous and conflicting content are refused and never applied", async () => {
  const a = fake({ outcome: "unmatched" }); assert.equal((await handleBankCallback(call(good), env, a.deps, NOW)).status, 202);
  const b = fake({ outcome: "ambiguous" }); assert.equal((await handleBankCallback(call(good), env, b.deps, NOW)).status, 409);
  const c = fake({ outcome: "rejected_conflict", duplicate: true }); assert.equal((await handleBankCallback(call(good), env, c.deps, NOW)).status, 409);
  assert.deepEqual([a.calls.apply, b.calls.apply, c.calls.apply], [0, 0, 0]);
});

test("a pending status is stored and ignored", async () => {
  const f = fake({ outcome: "ignored_status" });
  const r = await handleBankCallback(call({ ...good, status: "pending", amount_minor: null, account_number: "" }), env, f.deps, NOW);
  assert.equal(r.status, 200); assert.equal(f.calls.apply, 0);
});

test("a database failure answers 500 with no detail so the bank retries the same event", async () => {
  const deps: Deps = { async record() { throw new Error("password authentication failed for user secret_user"); }, async apply() { return "x"; } };
  const r = await handleBankCallback(call(good), env, deps, NOW);
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(await r.json()).includes("secret_user"));
});
