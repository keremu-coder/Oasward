import assert from "node:assert/strict";
import { test } from "node:test";
import { releaseHold, useCorePool, verifyChain, withSupportAuth, withTenant, type Pool } from "./core.server";

const T = "11111111-1111-4111-8111-111111111111";

function fake(log: string[], failOn?: string): Pool {
  const client = {
    async query(text: string) {
      log.push(text.split(" ")[0] + (text.includes("use_tenant") ? ":tenant" : ""));
      if (failOn && text.includes(failOn)) throw new Error("boom");
      return { rows: [{ result: { ok: true }, broken: null }] };
    },
    release() { log.push("release"); },
  };
  return { query: client.query, connect: async () => client };
}

test("the company is set first and the work commits", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const out = await releaseHold({ tenantId: T, hold: T, actor: T, decision: "release", reason: "checked with the supplier", stepUp: T, idempotencyKey: "k1", correlation: "c1" });
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(log, ["begin", "select:tenant", "select", "commit", "release"]);
  assert.equal(await verifyChain(T), null);
});

test("a failure rolls back and still gives the connection back", async () => {
  const log: string[] = [];
  useCorePool(fake(log, "release_hold"));
  await assert.rejects(releaseHold({ tenantId: T, hold: T, actor: T, decision: "release", reason: "checked with the supplier", stepUp: T, idempotencyKey: "k1", correlation: "c1" }));
  assert.equal(log.includes("rollback"), true);
  assert.equal(log.at(-1), "release");
  assert.equal(log.includes("commit"), false);
});

test("no company, no database work", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  await assert.rejects(withTenant("not-a-company", async () => 1));
  await assert.rejects(withTenant("' or 1=1 --", async () => 1));
  assert.deepEqual(log, []);
});

test("recording a fresh authentication uses the auth login, never the app login", async () => {
  const app: string[] = [];
  const auth: string[] = [];
  useCorePool(fake(app));
  useCorePool(fake(auth), "auth");
  const { recordStepUp } = await import("./core.server");
  await recordStepUp(T, T, "passkey");
  assert.deepEqual(app, []);
  assert.equal(auth.includes("commit"), true);
});

test("platform support authentication uses its own connection without tenant context", async () => {
  const app: string[] = [];
  const customerAuth: string[] = [];
  const supportAuth: string[] = [];
  useCorePool(fake(app));
  useCorePool(fake(customerAuth), "auth");
  useCorePool(fake(supportAuth), "supportAuth");
  await withSupportAuth(async (db) => {
    await db.query("select core.begin_support_login($1::bytea)", [Buffer.alloc(32)]);
  });
  assert.deepEqual(app, []);
  assert.deepEqual(customerAuth, []);
  assert.deepEqual(supportAuth, ["begin", "select", "commit", "release"]);
});

test("the health check names each login and flags row security that is not working", async () => {
  const mk = (me: string, seen: number): Pool => {
    const c = { async query() { return { rows: [{ me, seen }] }; }, release() {} };
    return { query: c.query, connect: async () => c };
  };
  const { coreHealth } = await import("./core.server");
  useCorePool(mk("oasward_app", 0));
  useCorePool(mk("oasward_auth", 0), "auth");
  assert.deepEqual(await coreHealth(), { app: "oasward_app", auth: "oasward_auth" });
  useCorePool(mk("oasward_app", 3));
  assert.equal((await coreHealth()).app, "ROW_SECURITY_NOT_ENFORCED");
});

test("every transaction pins READ COMMITTED whatever the server default is", async () => {
  const sent: string[] = [];
  const client = {
    async query(text: string) { sent.push(text); return { rows: [{ result: { ok: true }, broken: null }] }; },
    release() {},
  };
  useCorePool({ query: client.query, connect: async () => client } as never);
  await releaseHold({ tenantId: T, hold: T, actor: T, decision: "release", reason: "checked with the supplier", stepUp: T, idempotencyKey: "k1", correlation: "c1" });
  assert.equal(sent[0], "begin isolation level read committed");
});

test("a connection whose rollback fails is destroyed, not returned to the pool", async () => {
  let released: unknown = "none";
  const client = {
    async query(text: string) {
      if (text.startsWith("rollback")) throw new Error("connection lost");
      if (text.includes("release_hold")) throw new Error("boom");
      return { rows: [{ result: { ok: true }, broken: null }] };
    },
    release(destroy?: boolean) { released = destroy; },
  };
  useCorePool({ query: client.query, connect: async () => client } as never);
  await assert.rejects(releaseHold({ tenantId: T, hold: T, actor: T, decision: "release", reason: "checked with the supplier", stepUp: T, idempotencyKey: "k1", correlation: "c1" }), /boom/);
  assert.equal(released, true);
});
