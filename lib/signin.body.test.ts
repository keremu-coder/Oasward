import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-body-")));
process.env.MAVREN_SESSION_SECRET = "b".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

let counter = 0;
const post = async (raw: string | undefined, source = `10.0.${Math.floor(++counter / 250)}.${counter % 250}`) => {
  const { POST } = await import("../app/api/enter/route");
  const response = await POST(new Request("https://example.test/api/enter", { method: "POST", body: raw, headers: { "content-type": "application/json", "x-forwarded-for": source } }));
  return { status: response.status, body: (await response.json()) as { error?: string } };
};
const MALFORMED = "Send the person and the code as JSON.";

test("malformed bodies get 400 and the malformed message", async () => {
  const bad: Array<string | undefined> = [
    undefined, "", "not json", "null", "[]", "42", '"text"', "{}",
    '{"id":"","code":"x"}', '{"id":"   ","code":"x"}', '{"id":"owner"}', '{"code":"x"}',
    '{"id":5,"code":"x"}', '{"id":"owner","code":5}', '{"id":["owner"],"code":"x"}', '{"id":{"a":1},"code":"x"}',
    '{"id":"owner","code":{"a":1}}', '{"id":"owner","code":["x"]}', '{"id":"owner","code":null}',
    `{"id":"${"a".repeat(65)}","code":"x"}`, `{"id":"owner","code":"${"a".repeat(257)}"}`,
  ];
  for (const raw of bad) {
    const r = await post(raw);
    assert.equal(r.status, 400, `body ${String(raw).slice(0, 40)}`);
    assert.equal(r.body.error, MALFORMED);
  }
});

test("a company that is the wrong type or shape is a malformed request", async () => {
  for (const company of [5, true, ["home"], { id: "home" }, "co-xyz", "co-ABCDEF12", "co-1234567", "co-123456789", "../home", "home ", "HOME"]) {
    const r = await post(JSON.stringify({ id: "owner", code: "x", company }));
    assert.equal(r.status, 400, `company ${JSON.stringify(company)}`);
    assert.equal(r.body.error, MALFORMED);
  }
});

test("well-formed requests are not called malformed: unknown seat, wrong code, unknown company, empty or null company", async () => {
  const cases = [
    { id: "nobody-here", code: "x" },
    { id: "owner", code: "wrong synthetic code" },
    { id: "owner", code: "wrong synthetic code", company: "home" },
    { id: "owner", code: "wrong synthetic code", company: "" },
    { id: "owner", code: "wrong synthetic code", company: null },
    { id: "nobody-here", code: "x", company: "co-0123abcd" },
  ];
  let n = 0;
  for (const c of cases) {
    const r = await post(JSON.stringify(c), `10.1.0.${++n}`);
    assert.notEqual(r.body.error, MALFORMED, JSON.stringify(c));
    assert.ok([401, 429].includes(r.status), `${JSON.stringify(c)} -> ${r.status}`);
  }
  const stranger = await post(JSON.stringify({ id: "nobody-here", code: "x" }), "10.2.0.1");
  assert.equal(stranger.body.error, "That person and code do not match.");
});

test("extra and nested fields are ignored and never reach the sign-in", async () => {
  const r = await post('{"id":"nobody-here","code":"x","extra":{"deep":[1,{"a":2}]},"__proto__":{"admin":true},"constructor":{"prototype":{"x":1}}}', "10.3.0.1");
  assert.equal(r.status, 401);
  assert.equal(r.body.error, "That person and code do not match.");
  assert.equal(({} as Record<string, unknown>).admin, undefined);
});
