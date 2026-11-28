import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-addco-")));
process.env.MAVREN_SESSION_SECRET = "c".repeat(40);
process.env.OASWARD_LICENSED = "yes";
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ amaka: "5521" }));

function post(token: string, body: unknown): Request {
  return new Request("http://localhost/api/company", {
    method: "POST",
    headers: { cookie: `mavren-seat=${encodeURIComponent(token)}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("a finance seat cannot add a company, alone or hidden beside a bill, and the owner's open company does not move", async () => {
  const { issueSeat, readGroup } = await import("./door.server");
  const { POST } = await import("../app/api/company/route");
  const before = await readGroup();
  const token = await issueSeat("amaka");

  const alone = await POST(post(token, { newCompany: "Sneaky Ltd" }));
  assert.equal(alone.status, 403);

  const hidden = await POST(post(token, { bill: { vendorName: "Creek Diesel" }, newCompany: "Sneaky Ltd" }));
  assert.equal(hidden.status, 403, "a bill does not unlock the owner's actions");

  const after = await readGroup();
  assert.deepEqual(after.companies, before.companies);
  assert.equal(after.open, before.open);
  assert.deepEqual(after.openBy, before.openBy);
});
