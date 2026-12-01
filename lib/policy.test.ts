import { test } from "node:test";
import assert from "node:assert/strict";
import { changeApprovalLimit, cleanLimit } from "./policy.server";

test("a limit must be a whole naira amount inside the allowed range", () => {
  for (const naira of [0, -5, 9_999, 1_000_000_001, 1.5, "abc", "1e6", "", null, undefined, NaN]) {
    assert.ok("error" in cleanLimit({ naira, reason: "A long enough reason" }), `refused ${String(naira)}`);
  }
  const ok = cleanLimit({ naira: "500000", reason: "A long enough reason" });
  assert.ok(!("error" in ok) && ok.minor === 50_000_000);
});

test("a short reason is refused before the database is touched", async () => {
  const r = await changeApprovalLimit({ tenant: "00000000-0000-4000-8000-000000000001" } as never, "me", { naira: 500_000, reason: "short" });
  assert.ok("error" in r);
});
