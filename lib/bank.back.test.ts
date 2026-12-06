import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-back-")));
process.env.MAVREN_SESSION_SECRET = "k".repeat(40);

test("the bank's return trip first lands on a page that re-enters from this site, so Strict cookies travel", async () => {
  const { GET } = await import("../app/api/bank/back/route");
  const res = await GET(new Request("https://oasward.test/api/bank/back?code=abc&state=x%22%3E%3Cscript%3E"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /http-equiv="refresh" content="0;url=https:\/\/oasward\.test\/api\/bank\/back\?[^"]*go=1/);
  assert.ok(!html.includes("<script"), "the state value must not become markup");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("the second hop without a sign-in is closed, never linked", async () => {
  const { GET } = await import("../app/api/bank/back/route");
  const res = await GET(new Request("https://oasward.test/api/bank/back?code=abc&state=x&go=1"));
  assert.equal(res.status, 302);
  assert.match(res.headers.get("location") ?? "", /bank=closed/);
});
