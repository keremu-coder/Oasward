import assert from "node:assert/strict";
import { test } from "node:test";
import { ConflictError, SupabaseStore } from "./store";

// A stand-in for the database that follows the same rules as db/mavren.sql.
function database(options: { failReads?: boolean } = {}) {
  const records = new Map<string, { body: string; version: number }>();
  let lease: { token: string; until: number } | null = null;
  const calls: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const route = url.pathname.replace("/rest/v1/", "");
    calls.push(route);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (route === "mavren_records") {
      if (options.failReads) return new Response("boom", { status: 500 });
      const name = decodeURIComponent((url.searchParams.get("name") ?? "").replace(/^eq\./, ""));
      const row = records.get(name);
      return json(row ? [{ body: row.body, version: row.version }] : []);
    }
    if (route === "rpc/mavren_acquire") {
      if (lease && lease.until > Date.now()) return json(false);
      lease = { token: body.p_token, until: Date.now() + body.p_seconds * 1000 };
      return json(true);
    }
    if (route === "rpc/mavren_release") {
      if (lease?.token === body.p_token) lease = { token: lease.token, until: 0 };
      return new Response(null, { status: 204 });
    }
    if (route === "rpc/mavren_put") {
      const row = records.get(body.p_name);
      if (body.p_expected === null) {
        if (row) return json({ message: "mavren_conflict" }, 400);
        records.set(body.p_name, { body: body.p_body, version: 1 });
        return json(1);
      }
      if (!row || row.version !== body.p_expected) return json({ message: "mavren_conflict" }, 400);
      records.set(body.p_name, { body: body.p_body, version: row.version + 1 });
      return json(row.version + 1);
    }
    return new Response("unknown", { status: 404 });
  };
  return { records, calls, request, holdLease: (token: string, ms: number) => (lease = { token, until: Date.now() + ms }) };
}

const make = (db: ReturnType<typeof database>, patienceMs = 2000) => new SupabaseStore("https://db.example", "server-key", db.request, 30, patienceMs);

test("a missing record is null, a saved record comes back, and saves are numbered", async () => {
  const db = database();
  const store = make(db);
  assert.equal(await store.get("/somewhere/data/ledger.json"), null);
  await store.critical(async () => {
    assert.equal(await store.get("/x/ledger.json"), null);
    await store.put("/x/ledger.json", "v1.first");
    await store.put("/x/ledger.json", "v1.second");
  });
  assert.equal(await store.get("/y/ledger.json"), "v1.second");
  assert.equal(db.records.get("ledger.json")?.version, 2);
});

test("a read that fails is an error, never an empty record", async () => {
  const store = make(database({ failReads: true }));
  await assert.rejects(() => store.get("/x/codes.json"), /did not answer/);
});

test("a save outside one change is refused", async () => {
  const store = make(database());
  await assert.rejects(() => store.put("/x/ledger.json", "v1.a"), /inside one change/);
});

test("a save based on an old read is refused and the newer record stays", async () => {
  const db = database();
  const store = make(db);
  await store.critical(async () => {
    await store.get("/x/keys.json");
    await store.put("/x/keys.json", "v1.one");
  });
  await assert.rejects(
    () =>
      store.critical(async () => {
        await store.get("/x/keys.json");
        // Another server replaces the record after this one read it, as if the lease had run out.
        db.records.set("keys.json", { body: "v1.theirs", version: 2 });
        await store.put("/x/keys.json", "v1.mine");
      }),
    (error) => error instanceof ConflictError,
  );
  assert.equal(db.records.get("keys.json")?.body, "v1.theirs");
});

test("creating a record that appeared meanwhile is refused", async () => {
  const db = database();
  const store = make(db);
  await assert.rejects(
    () =>
      store.critical(async () => {
        await store.get("/x/factors.json");
        db.records.set("factors.json", { body: "v1.theirs", version: 1 });
        await store.put("/x/factors.json", "v1.mine");
      }),
    (error) => error instanceof ConflictError,
  );
  assert.equal(db.records.get("factors.json")?.body, "v1.theirs");
});

test("changes from many requests run one after another, so no two read the same old record", async () => {
  const db = database();
  const store = make(db, 20_000);
  let inside = 0;
  let overlap = false;
  const bump = () =>
    store.critical(async () => {
      inside += 1;
      if (inside > 1) overlap = true;
      const before = Number((await store.get("/x/count.json")) ?? "0");
      await new Promise((resolve) => setTimeout(resolve, 3));
      await store.put("/x/count.json", String(before + 1));
      inside -= 1;
    });
  await Promise.all(Array.from({ length: 12 }, bump));
  assert.equal(overlap, false);
  assert.equal(db.records.get("count.json")?.body, "12");
});

test("a change inside a change does not wait for itself", async () => {
  const store = make(database());
  const value = await store.critical(() => store.critical(async () => "inner"));
  assert.equal(value, "inner");
});

test("the lease is given back when a change fails", async () => {
  const db = database();
  const store = make(db);
  await assert.rejects(() => store.critical(async () => { throw new Error("broke"); }), /broke/);
  assert.equal(await store.critical(async () => "next one runs"), "next one runs");
});

test("when another server holds the lease too long, the change is refused instead of running", async () => {
  const db = database();
  db.holdLease("someone else", 60_000);
  const store = make(db, 200);
  let ran = false;
  await assert.rejects(() => store.critical(async () => { ran = true; }), /busy/);
  assert.equal(ran, false);
});
