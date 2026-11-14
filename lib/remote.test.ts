import assert from "node:assert/strict";
import { test } from "node:test";
import { remoteConfig, SupabaseStore, supabaseLocker, type RemoteConfig } from "./remote";
import { store } from "./store";

// A stand-in for the parts of Supabase's REST interface that Mavren uses. It behaves the way Supabase does:
// a plain insert on a taken key is ignored and returns no row, and a delete matches on the filters it is given.
function fakeSupabase() {
  const records = new Map<string, string>();
  const locks = new Map<string, { owner: string; until: string }>();
  const calls: string[] = [];
  let failNext = 0;

  const send = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push(`${method} ${table}`);
    assert.ok(headers.apikey && headers.Authorization === `Bearer ${headers.apikey}`, "every call carries the server key");
    if (failNext > 0) {
      failNext--;
      return new Response("nope", { status: 500 });
    }
    const eq = (field: string): string | null => {
      const value = url.searchParams.get(field);
      return value && value.startsWith("eq.") ? value.slice(3) : null;
    };
    const json = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });

    if (table === "mavren_records") {
      if (method === "GET") {
        const name = eq("name");
        return json(name !== null && records.has(name) ? [{ body: records.get(name) }] : []);
      }
      const row = JSON.parse(String(init?.body)) as { name: string; body: string };
      records.set(row.name, row.body);
      return new Response(null, { status: 201 });
    }
    if (table === "mavren_locks") {
      if (method === "DELETE") {
        const name = eq("name");
        const owner = eq("owner");
        const before = url.searchParams.get("until");
        const limit = before && before.startsWith("lt.") ? before.slice(3) : null;
        for (const [key, row] of [...locks]) {
          if (key !== name) continue;
          if (owner !== null && row.owner !== owner) continue;
          if (limit !== null && !(row.until < limit)) continue;
          locks.delete(key);
        }
        return new Response(null, { status: 204 });
      }
      const row = JSON.parse(String(init?.body)) as { name: string; owner: string; until: string };
      if (locks.has(row.name)) return json([], 201);
      locks.set(row.name, { owner: row.owner, until: row.until });
      return json([row], 201);
    }
    return new Response("unknown", { status: 404 });
  };
  return {
    records,
    locks,
    calls,
    failNext: (n: number) => {
      failNext = n;
    },
    config: { url: "https://example.supabase.co", key: "service-role-key-for-tests-0123456789", fetch: send as typeof fetch } satisfies RemoteConfig,
  };
}

const quick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

test("a record is read back as it was saved, by file name and not by folder", async () => {
  const fake = fakeSupabase();
  const supa = new SupabaseStore(fake.config);
  assert.equal(await supa.get("/var/task/data/ledger.json"), null);
  await supa.put("/var/task/data/ledger.json", "v1.sealed-one");
  assert.equal(await supa.get("/elsewhere/data/ledger.json"), "v1.sealed-one");
  await supa.put("/var/task/data/ledger.json", "v1.sealed-two");
  assert.equal(await supa.get("/var/task/data/ledger.json"), "v1.sealed-two");
  assert.equal(await supa.get("/var/task/data/codes.json"), null);
  assert.equal(fake.records.size, 1);
});

test("a refused read throws and never looks like an empty book", async () => {
  const fake = fakeSupabase();
  const supa = new SupabaseStore(fake.config);
  await supa.put("ledger.json", "v1.keep-me");
  fake.failNext(1);
  await assert.rejects(() => supa.get("ledger.json"), /refused a read \(500\)/);
  assert.equal(await supa.get("ledger.json"), "v1.keep-me");
});

test("a refused save throws, and the old record stays", async () => {
  const fake = fakeSupabase();
  const supa = new SupabaseStore(fake.config);
  await supa.put("ledger.json", "v1.old");
  fake.failNext(1);
  await assert.rejects(() => supa.put("ledger.json", "v1.new"), /refused a save \(500\)/);
  assert.equal(await supa.get("ledger.json"), "v1.old");
});

test("servers that share only the lock table still save one at a time", async () => {
  const fake = fakeSupabase();
  const book = { n: 0 };
  let inside = 0;
  let most = 0;
  const server = () => supabaseLocker(fake.config, { sleep: quick });
  const job = async () => {
    inside++;
    most = Math.max(most, inside);
    const seen = book.n;
    await new Promise((resolve) => setTimeout(resolve, 3));
    book.n = seen + 1;
    inside--;
  };
  await Promise.all(Array.from({ length: 8 }, () => server()("ledger", job)));
  assert.equal(book.n, 8, "no save was lost");
  assert.equal(most, 1, "two jobs were never inside at once");
  assert.equal(fake.locks.size, 0, "every lock was let go");
});

test("different keys do not wait for each other", async () => {
  const fake = fakeSupabase();
  const lock = supabaseLocker(fake.config, { sleep: quick });
  let inside = 0;
  let most = 0;
  const job = async () => {
    inside++;
    most = Math.max(most, inside);
    await new Promise((resolve) => setTimeout(resolve, 10));
    inside--;
  };
  await Promise.all([lock("ledger", job), lock("codes", job), lock("strikes", job)]);
  assert.equal(most, 3);
});

test("a lock is let go when the job throws, and the error comes through", async () => {
  const fake = fakeSupabase();
  const lock = supabaseLocker(fake.config, { sleep: quick });
  await assert.rejects(() => lock("ledger", async () => { throw new Error("boom"); }), /boom/);
  assert.equal(fake.locks.size, 0);
  assert.equal(await lock("ledger", async () => "again"), "again");
});

test("a lock left by a server that died ends by itself", async () => {
  const fake = fakeSupabase();
  fake.locks.set("ledger", { owner: "dead-server", until: new Date(Date.now() - 1000).toISOString() });
  const lock = supabaseLocker(fake.config, { sleep: quick });
  assert.equal(await lock("ledger", async () => "ran"), "ran");
});

test("a lock that is still held makes the next request give up with a plain message, and the holder keeps it", async () => {
  const fake = fakeSupabase();
  fake.locks.set("ledger", { owner: "someone-else", until: new Date(Date.now() + 60_000).toISOString() });
  let clock = Date.now();
  const lock = supabaseLocker(fake.config, { waitMs: 500, now: () => clock, sleep: async (ms) => { clock += ms + 200; } });
  let ran = false;
  await assert.rejects(() => lock("ledger", async () => { ran = true; }), /busy with another request/);
  assert.equal(ran, false, "the job did not run without the lock");
  assert.equal(fake.locks.get("ledger")?.owner, "someone-else", "the holder was not touched");
});

test("a failing lock table stops the job and does not run it unlocked", async () => {
  const fake = fakeSupabase();
  const lock = supabaseLocker(fake.config, { sleep: quick });
  let ran = false;
  fake.failNext(1);
  await assert.rejects(() => lock("ledger", async () => { ran = true; }), /refused a lock clean-up \(500\)/);
  assert.equal(ran, false);
});

test("the Supabase settings: none means files, half set stops, and the public name works", () => {
  const keep = { url: process.env.SUPABASE_URL, pub: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  const set = (name: string, value: string | undefined) => (value === undefined ? delete process.env[name] : (process.env[name] = value));
  try {
    set("SUPABASE_URL", undefined);
    set("NEXT_PUBLIC_SUPABASE_URL", undefined);
    set("SUPABASE_SERVICE_ROLE_KEY", undefined);
    assert.equal(remoteConfig(), null);

    set("SUPABASE_URL", "https://abc.supabase.co/");
    assert.throws(() => remoteConfig(), /SUPABASE_SERVICE_ROLE_KEY must be set/);

    set("SUPABASE_SERVICE_ROLE_KEY", "service-role-key-for-tests-0123456789");
    assert.deepEqual(remoteConfig(), { url: "https://abc.supabase.co", key: "service-role-key-for-tests-0123456789" });

    set("SUPABASE_URL", "http://abc.supabase.co");
    assert.throws(() => remoteConfig(), /must start with https/);

    set("SUPABASE_URL", "http://127.0.0.1:54321");
    assert.equal(remoteConfig()?.url, "http://127.0.0.1:54321");

    set("SUPABASE_URL", undefined);
    set("NEXT_PUBLIC_SUPABASE_URL", "https://pub.supabase.co");
    assert.equal(remoteConfig()?.url, "https://pub.supabase.co");

    set("NEXT_PUBLIC_SUPABASE_URL", undefined);
    set("SUPABASE_SERVICE_ROLE_KEY", "short");
    set("SUPABASE_URL", "https://abc.supabase.co");
    assert.throws(() => remoteConfig(), /SUPABASE_SERVICE_ROLE_KEY must be set/);
  } finally {
    set("SUPABASE_URL", keep.url);
    set("NEXT_PUBLIC_SUPABASE_URL", keep.pub);
    set("SUPABASE_SERVICE_ROLE_KEY", keep.key);
  }
});

test("a Vercel server with no record store stops and does not fall back to a file", () => {
  const keep = { vercel: process.env.VERCEL, url: process.env.SUPABASE_URL, pub: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  try {
    process.env.VERCEL = "1";
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.throws(() => store(), /no record store/);
  } finally {
    if (keep.vercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = keep.vercel;
    if (keep.url !== undefined) process.env.SUPABASE_URL = keep.url;
    if (keep.pub !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = keep.pub;
    if (keep.key !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = keep.key;
  }
});
