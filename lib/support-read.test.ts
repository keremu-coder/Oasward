import assert from "node:assert/strict";
import test from "node:test";
import { cleanRead } from "./support-read.server";

const company = "0b6f3c1e-8a2d-4f1a-9a7e-2c1d5e6f7a80";

test("a valid request is cleaned and the company is lowercased", () => {
  const out = cleanRead({ company: company.toUpperCase(), scope: "diagnostics", purpose: "  Slow dashboard report  " });
  assert.deepEqual(out, { company, scope: "diagnostics", purpose: "Slow dashboard report" });
});

test("only the two permitted scopes are accepted", () => {
  assert.ok("error" in cleanRead({ company, scope: "raw_records", purpose: "Slow dashboard report" }));
  assert.ok("error" in cleanRead({ company, scope: undefined, purpose: "Slow dashboard report" }));
  assert.ok(!("error" in cleanRead({ company, scope: "read_summary", purpose: "Slow dashboard report" })));
});

test("a company reference that is not a uuid is refused before the database", () => {
  assert.ok("error" in cleanRead({ company: "acme", scope: "diagnostics", purpose: "Slow dashboard report" }));
  assert.ok("error" in cleanRead({ company: "'; drop table x;--", scope: "diagnostics", purpose: "Slow dashboard report" }));
});

test("the purpose must be 5 to 300 characters", () => {
  assert.ok("error" in cleanRead({ company, scope: "diagnostics", purpose: "hi" }));
  assert.ok("error" in cleanRead({ company, scope: "diagnostics", purpose: "x".repeat(301) }));
});
