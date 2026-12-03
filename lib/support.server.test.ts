import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { allowSupport, cleanGrant, endSupport, listSupport, sayWhy } from "./support.server";

const T = "11111111-1111-4111-8111-111111111111";
const who = { tenant: T, owner: T, key: "home" };

function fake(log: string[], failOn?: string, failWith = "fresh_authentication_required: x"): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.split("(")[0].replace("select ", "") + (values ? ":" + String(values[2] ?? "") : ""));
      if (failOn && text.includes(failOn)) throw new Error(failWith);
      if (text.includes("list_support_grants")) return { rows: [{ id: T, scope: "read_summary", reason: "Help with a stuck bill", starts_at: "2026-11-19T01:00:00Z", expires_at: "2026-11-19T03:00:00Z", revoked_at: null, state: "open" }] };
      return { rows: [{ id: T }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input is refused before the database is touched", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  useCorePool(fake(log), "auth");
  for (const bad of [
    { scope: "raw_records", hours: 2, reason: "Customer asked for help with a bill" },
    { scope: "read_summary", hours: 48, reason: "Customer asked for help with a bill" },
    { scope: "read_summary", hours: 1.5, reason: "Customer asked for help with a bill" },
    { scope: "read_summary", hours: 2, reason: "help" },
    { scope: "read_summary", hours: 2, reason: "x".repeat(301) },
  ]) assert.ok("error" in (await allowSupport(who, bad)));
  assert.deepEqual(log, []);
  assert.deepEqual(cleanGrant({ scope: "diagnostics", hours: "3", reason: "  Customer asked for help with a bill " }), { scope: "diagnostics", hours: 3, reason: "Customer asked for help with a bill" });
});

test("a grant records a fresh authentication with the auth login, then grants with the app login", async () => {
  const app: string[] = [];
  const auth: string[] = [];
  useCorePool(fake(app));
  useCorePool(fake(auth), "auth");
  const out = await allowSupport(who, { scope: "read_summary", hours: 2, reason: "Customer asked for help with a stuck bill" });
  assert.deepEqual(out, { ok: true, id: T });
  assert.equal(auth.some((line) => line.startsWith("core.record_step_up")), true);
  assert.equal(app.some((line) => line.startsWith("core.grant_support_access")), true);
  assert.equal(app.some((line) => line.startsWith("core.record_step_up")), false);
});

test("a database refusal becomes a plain sentence with no database text", async () => {
  const app: string[] = [];
  useCorePool(fake(app, "grant_support_access", "owner_authority_required: only an active owner can allow support access"));
  useCorePool(fake([]), "auth");
  const out = await allowSupport(who, { scope: "diagnostics", hours: 1, reason: "Customer asked for help with a stuck bill" });
  assert.deepEqual(out, { error: "Only the owner can do this." });
  assert.equal(sayWhy(new Error("some odd text with Harbor Light 49,600,000")), "That did not work. Nothing was changed.");
});

test("ending and listing work, and a bad id never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await endSupport(who, "1; drop table core.support_grants")));
  assert.deepEqual(log, []);
  assert.deepEqual(await endSupport(who, T), { ok: true });
  const list = await listSupport(who);
  assert.equal(list[0].state, "open");
  assert.equal(list[0].expiresAt, "2026-11-19T03:00:00.000Z");
});
