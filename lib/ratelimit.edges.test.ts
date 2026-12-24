// Pins what the rate limiter counts, where its route patterns start and end, and its exact limits. Found by mutation testing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupOf, sharedGuard } from "./ratelimit";

const req = (pathname: string, method = "POST", source = "9.9.9.9") =>
  new Request(`https://example.test${pathname}`, { method, headers: { "x-forwarded-for": source } });

test("every sign-in route is counted in its own group, with or without a trailing slash", () => {
  const table: Array<[string, string]> = [
    ["/api/enter/face", "face"], ["/api/enter/factor", "factor"], ["/api/enter/recover", "recover"], ["/api/enter/recovery", "recover"],
    ["/api/enter/claim", "claim"], ["/api/enter/seat", "seat"], ["/api/enter/people", "seat"], ["/api/enter/away", "seat"],
    ["/api/enter", "enter"], ["/api/register", "register"], ["/api/registry", "registry"], ["/api/adopt", "adopt"], ["/api/support/access", "support-access"],
  ];
  for (const [path, group] of table) {
    assert.equal(groupOf(req(path)), group, path);
    assert.equal(groupOf(req(`${path}/`)), group, `${path}/`);
  }
});

test("a path that only contains a sign-in route, or goes past it, is not counted", () => {
  for (const [path] of [["/api/enter/face"], ["/api/enter/factor"], ["/api/enter/recover"], ["/api/enter/claim"], ["/api/enter/seat"], ["/api/enter"], ["/api/register"], ["/api/registry"], ["/api/adopt"], ["/api/support/access"]]) {
    assert.equal(groupOf(req(`/x${path}`)), null, `prefix: ${path}`);
    assert.equal(groupOf(req(`${path}/more`)), null, `suffix: ${path}`);
  }
  assert.equal(groupOf(req("/api/enter/seats")), null);
  assert.equal(groupOf(req("/api/enter/recoveryy")), null);
});

test("only writes are counted; an address that is not a URL is not counted", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) assert.equal(groupOf(req("/api/enter", method)), null, method);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal(groupOf(req("/api/enter", method)), "enter", method);
  assert.equal(groupOf({ method: "POST", url: "not a url" } as unknown as Request), null);
});

test("the limit is exactly 30 a minute: 30 pass, the 31st is refused; a count that is not a finite number is not a refusal", async () => {
  const at = (n: number) => sharedGuard(req("/api/enter"), async () => n);
  assert.equal(await at(1), null);
  assert.equal(await at(30), null);
  const refused = await at(31);
  assert.ok(refused && refused.status === 429);
  assert.equal(refused.headers.get("cache-control"), "no-store");
  assert.match(refused.headers.get("content-type") ?? "", /json/);
  assert.equal(await at(Number.NaN), null);
  assert.equal(await at(Number.POSITIVE_INFINITY), null);
});

test("the counter gets a 60-second window and a 40-character key that depends on group and source but never contains the address", async () => {
  const seen: Array<[string, number]> = [];
  const count = async (key: string, window: number) => { seen.push([key, window]); return 1; };
  await sharedGuard(req("/api/enter", "POST", "7.7.7.7"), count);
  await sharedGuard(req("/api/enter", "POST", "7.7.7.8"), count);
  await sharedGuard(req("/api/enter/face", "POST", "7.7.7.7"), count);
  await sharedGuard(req("/api/enter", "POST", "7.7.7.7"), count);
  assert.ok(seen.every(([key, window]) => /^[0-9a-f]{40}$/.test(key) && window === 60));
  assert.equal(seen[0][0], seen[3][0], "same group and source: same key");
  assert.equal(new Set(seen.map(([key]) => key)).size, 3, "a different source or group: a different key");
  assert.ok(seen.every(([key]) => !key.includes("7.7.7")));
  assert.equal(seen.length, 4);
  assert.equal(await sharedGuard(req("/api/core/payables"), count), null);
  assert.equal(seen.length, 4, "an uncounted route never calls the counter");
});

test("an unreachable counter warns once a minute, names the group, and never refuses", async () => {
  const broken = async () => { throw new Error("down"); };
  const lines: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => { lines.push(line); };
  const base = Date.now() + 50_000_000;
  try {
    assert.equal(await sharedGuard(req("/api/enter/face"), broken, base), null);
    assert.equal(await sharedGuard(req("/api/enter/face"), broken, base + 59_999), null);
    assert.equal(lines.length, 1, "the second failure inside a minute does not warn again");
    assert.equal(await sharedGuard(req("/api/enter/face"), broken, base + 60_001), null);
    assert.equal(lines.length, 2, "a minute later it warns again");
  } finally { console.warn = warn; }
  assert.deepEqual(JSON.parse(lines[0]), { event: "shared_rate_unavailable", group: "face" });
});
