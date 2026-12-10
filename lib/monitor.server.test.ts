import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
import { buildReport, reportError, resetMonitorForTests, routeShape, shouldSend, webhookUrl } from "./monitor.server";

beforeEach(() => resetMonitorForTests());

test("routes are named without ids, tokens or query strings", () => {
  assert.equal(routeShape("/api/core/orders/3f2c1a9e-1111-4222-8333-444455556666/gate?x=secret"), "/api/core/orders/:id/gate");
  assert.equal(routeShape("/witness/abcdefghijklmnopqrstuvwxyz0123"), "/witness/:token");
  assert.equal(routeShape("/api/core/payments/12345"), "/api/core/payments/:n");
});

test("only an https address without a password is accepted", () => {
  assert.ok(webhookUrl("https://hooks.example.com/x"));
  for (const bad of ["http://hooks.example.com/x", "https://u:p@hooks.example.com/x", "ftp://x", "nonsense", "", undefined]) assert.equal(webhookUrl(bad), null);
});

test("the report holds no error text, body or person", () => {
  const r = buildReport(Object.assign(new Error("account 0123456789 failed for ada@x.com"), { digest: "abc123" }), { path: "/api/core/payments?token=zzz", method: "POST" });
  assert.deepEqual(Object.keys(r).sort(), ["at", "digest", "kind", "method", "route"]);
  assert.equal(r.kind, "Error"); assert.equal(r.digest, "abc123"); assert.equal(r.route, "/api/core/payments");
  assert.doesNotMatch(JSON.stringify(r), /0123456789|ada@|zzz/);
});

test("one report per route per minute", () => {
  assert.equal(shouldSend("/a", 1000), true);
  assert.equal(shouldSend("/a", 1500), false);
  assert.equal(shouldSend("/b", 1500), true);
  assert.equal(shouldSend("/a", 62000), true);
});

test("nothing is sent without a valid address, and a failed send never throws", async () => {
  assert.equal(await reportError(new Error("x"), { path: "/p", method: "GET" }, {}), "skipped");
  assert.equal(await reportError(new Error("x"), { path: "/p", method: "GET" }, { OASWARD_ERROR_WEBHOOK_URL: "http://insecure.example.com" }), "skipped");
  const real = globalThis.fetch; let body = "";
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { body = String(init?.body); return new Response("ok", { status: 200 }); }) as typeof fetch;
  assert.equal(await reportError(new TypeError("secret text"), { path: "/p/3f2c1a9e-1111-4222-8333-444455556666", method: "POST" }, { OASWARD_ERROR_WEBHOOK_URL: "https://hooks.example.com/x" }), "sent");
  assert.match(body, /TypeError/); assert.doesNotMatch(body, /secret text|3f2c1a9e/);
  resetMonitorForTests();
  globalThis.fetch = (async () => { throw new Error("down"); }) as typeof fetch;
  assert.equal(await reportError(new Error("x"), { path: "/q", method: "GET" }, { OASWARD_ERROR_WEBHOOK_URL: "https://hooks.example.com/x" }), "failed");
  globalThis.fetch = real;
});
