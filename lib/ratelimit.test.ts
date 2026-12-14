import assert from "node:assert/strict";
import { test } from "node:test";
import { resetFlood } from "./flood";
import { groupOf, sharedGuard } from "./ratelimit";
import { FileStore, SupabaseStore, serial, useStore } from "./store";

const post = (pathname: string, source: string, extra: Record<string, string> = {}, method = "POST") =>
  new Request(`https://example.test${pathname}`, { method, headers: { "x-forwarded-for": source, ...extra } });

// A shared counter that behaves like public.mavren_rate_hit: one table, many servers.
function sharedCounter() {
  const table = new Map<string, number>();
  const hit = async (key: string) => { const n = (table.get(key) ?? 0) + 1; table.set(key, n); return n; };
  return { table, hit };
}
class CountingStore extends FileStore {
  constructor(public hit: (key: string, windowSeconds: number) => Promise<number>) { super(); }
}

test("only sign-in writes are counted: reads and other routes are not", () => {
  assert.equal(groupOf(post("/api/enter", "1.1.1.1")), "enter");
  assert.equal(groupOf(post("/api/enter/factor", "1.1.1.1")), "factor");
  assert.equal(groupOf(post("/api/enter/recover", "1.1.1.1")), "recover");
  assert.equal(groupOf(post("/api/enter/recovery", "1.1.1.1")), "recover");
  assert.equal(groupOf(post("/api/enter/face", "1.1.1.1")), "face");
  assert.equal(groupOf(post("/api/register", "1.1.1.1")), "register");
  assert.equal(groupOf(post("/api/registry", "1.1.1.1")), "registry");
  assert.equal(groupOf(post("/api/enter", "1.1.1.1", {}, "GET")), null);
  assert.equal(groupOf(post("/api/core/payables", "1.1.1.1")), null);
  assert.equal(groupOf(post("/api/enter/factor/extra", "1.1.1.1")), null);
});

test("the limit holds across server instances: a fresh in-memory guard does not reset it", async () => {
  const { hit } = sharedCounter();
  let refused = 0;
  for (let i = 0; i < 40; i++) {
    resetFlood(); // a different server instance, with an empty in-memory count each time
    if (await sharedGuard(post("/api/enter/factor", "9.9.9.9"), hit)) refused++;
  }
  assert.equal(refused, 10, "30 allowed, the other 10 refused, however many instances took the requests");
});

test("the refusal is a 429 with retry-after, and says nothing about people", async () => {
  const { hit } = sharedCounter();
  let last: Response | null = null;
  for (let i = 0; i < 31; i++) last = await sharedGuard(post("/api/enter", "8.8.8.8"), hit);
  assert.ok(last);
  assert.equal(last.status, 429);
  assert.equal(last.headers.get("retry-after"), "60");
  assert.equal((await last.json()).error, "Too many tries from this place. Wait a minute.");
});

test("each route group and each source is counted on its own", async () => {
  const { hit } = sharedCounter();
  for (let i = 0; i < 30; i++) assert.equal(await sharedGuard(post("/api/enter/factor", "7.7.7.7"), hit), null);
  assert.ok(await sharedGuard(post("/api/enter/factor", "7.7.7.7"), hit), "factor is over its limit");
  assert.equal(await sharedGuard(post("/api/enter/face", "7.7.7.7"), hit), null, "another group is not affected");
  assert.equal(await sharedGuard(post("/api/enter/factor", "7.7.7.8"), hit), null, "another source is not affected");
});

test("a caller cannot dodge the count by writing their own forwarding header", async () => {
  const { hit } = sharedCounter();
  let refused = 0;
  for (let i = 0; i < 40; i++) {
    // The proxy appends the real address last. Whatever the caller puts first is ignored.
    if (await sharedGuard(post("/api/enter", `1.2.3.${i}, 6.6.6.6`), hit)) refused++;
  }
  assert.equal(refused, 10);
});

test("a count that cannot be reached does not refuse people for that reason alone", async () => {
  const broken = async () => { throw new Error("database down"); };
  const warn = console.warn; const lines: string[] = [];
  console.warn = (line: string) => { lines.push(line); };
  try {
    for (let i = 0; i < 50; i++) assert.equal(await sharedGuard(post("/api/enter", "5.5.5.5"), broken, Date.now() + i), null);
  } finally { console.warn = warn; }
  assert.equal(await sharedGuard(post("/api/enter", "5.5.5.5"), undefined), null, "a store with no shared count is skipped");
  assert.ok(lines.length >= 1 && lines.every((l) => !l.includes("5.5.5.5")), "the warning never carries the address");
});

test("serial() refuses over-limit sign-in writes before the handler runs, and leaves other routes alone", async () => {
  const { hit } = sharedCounter();
  useStore(new CountingStore(hit));
  let ran = 0;
  const handler = serial(async (_request: Request) => { ran++; return new Response("ok"); });
  try {
    resetFlood();
    for (let i = 0; i < 30; i++) { resetFlood(); assert.equal((await handler(post("/api/enter/recover", "4.4.4.4"))).status, 200); }
    resetFlood();
    assert.equal((await handler(post("/api/enter/recover", "4.4.4.4"))).status, 429);
    assert.equal(ran, 30, "the refused request never reached the handler");
    resetFlood();
    assert.equal((await handler(post("/api/core/payables", "4.4.4.4"))).status, 200, "a route outside the sign-in family is not counted");
  } finally { useStore(new FileStore()); resetFlood(); }
});

test("SupabaseStore.hit sends the hashed key and window to mavren_rate_hit and returns the count", async () => {
  const seen: Array<{ route: string; body: Record<string, unknown> }> = [];
  const request: typeof fetch = async (input, init) => {
    seen.push({ route: new URL(String(input)).pathname.replace("/rest/v1/", ""), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(seen.length), { status: 200 });
  };
  const store = new SupabaseStore("https://db.example.test", "server-key-synthetic", request);
  assert.equal(await store.hit("abc12345", 60), 1);
  assert.equal(await store.hit("abc12345", 60), 2);
  assert.deepEqual(seen[0], { route: "rpc/mavren_rate_hit", body: { p_key: "abc12345", p_window_seconds: 60 } });
  const missing = new SupabaseStore("https://db.example.test", "k", async () => new Response("not found", { status: 404 }));
  await assert.rejects(() => missing.hit("abc12345", 60), /did not answer/);
});
