import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { retireSeat, sayWhy, whoAmI } from "./people.server";

const T = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const PERSON = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: OWNER, key: "co-12345678" };
const home = { tenant: T, owner: OWNER, key: "home" };

function fake(log: string[], failWith?: string): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (failWith && text.includes("legacy_person")) throw new Error(failWith);
      if (text.includes("legacy_person")) return { rows: [{ id: PERSON }] };
      if (text.includes("my_permissions")) return { rows: [{ permissions: ["goods.receive", "gate.record"] }] };
      return { rows: [{}] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("the owner is never mapped through the seat door", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const me = await whoAmI(home, { id: "owner", name: "The owner", role: "chairman", companyKey: "home" });
  assert.ok(!("error" in me) && me.identity === OWNER);
  assert.equal(log.some((line) => line.includes("legacy_person")), false);
});

test("another seat gets its own identity and role-based permissions", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const me = await whoAmI(company, { id: "site1", name: "Emeka", role: "site", companyKey: "co-12345678" });
  assert.ok(!("error" in me) && me.identity === PERSON && me.permissions.includes("goods.receive"));
  assert.ok(log.some((line) => line.includes("legacy_person") && line.includes('"site1"')));
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], "role_changed: this seat changed role; the owner must retire it"));
  const out = await whoAmI(company, { id: "fin1", name: "Amaka", role: "finance", companyKey: "co-12345678" });
  assert.ok("error" in out && /changed role/.test(out.error) && !/role_changed/.test(out.error));
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
  useCorePool(fake([]));
  assert.deepEqual(await retireSeat(company, "fin1"), { ok: true });
});

test("the customer CEO receives the recorded company owner identity, never a staff identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const me = await whoAmI(company, { id: "ceo", name: "Ngozi Eze", role: "chairman", companyKey: "co-12345678" });
  assert.ok(!("error" in me), "the genuine customer CEO is accepted");
  assert.equal(me.identity, OWNER);
  assert.deepEqual(me.permissions, ["goods.receive", "gate.record"]);
  assert.equal(log.some((line) => line.includes("legacy_person")), false);
});

test("the group owner receives owner authority in each explicitly bound company", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const me = await whoAmI(company, { id: "owner", name: "The owner", role: "chairman", companyKey: "co-12345678" });
  assert.ok(!("error" in me));
  assert.equal(me.identity, OWNER);
  assert.equal(log.some((line) => line.includes("legacy_person")), false);
});

test("a chairman identity with an invalid company binding is refused", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const forged = await whoAmI(company, { id: "owner", name: "The owner", role: "chairman", companyKey: "co-87654321" });
  assert.ok("error" in forged);
  assert.equal(log.some((line) => line.includes("my_permissions")), false);
});

test("an owner identity without an explicit company binding is refused", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const unbound = await whoAmI(company, { id: "owner", name: "The owner", role: "chairman", companyKey: "" });
  assert.ok("error" in unbound);
  assert.equal(log.some((line) => line.includes("my_permissions") || line.includes("legacy_person")), false);
});

test("an owner binding for one company cannot be reused against another tenant", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const wrongTenant = { tenant: T, owner: OWNER, key: "co-87654321" };
  const me = await whoAmI(wrongTenant, { id: "owner", name: "The owner", role: "chairman", companyKey: "co-12345678" });
  assert.ok("error" in me);
  assert.equal(log.some((line) => line.includes("my_permissions")), false);
});
