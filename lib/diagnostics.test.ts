import assert from "node:assert/strict";
import { test } from "node:test";
import { assertContentFree } from "./diagnostics.server";

test("counts, yes/no answers and plain words pass", () => {
  assert.doesNotThrow(() => assertContentFree({
    made: "2026-11-18T21:11:00.000Z", build: "257-ce42", store: "supabase", faceCheck: "relaxed", oldKeyStillSet: false,
    records: { ledger: "opens-v2", codes: "missing" }, counts: { payments: 12, vendors: 4, people: "error" }, core: { mode: "on", app: "app", auth: "auth" },
  }));
});

test("a name, an amount with words, a bill number, a phone number or a note is refused", () => {
  for (const leak of ["Chinedu Okoro", "Corrosion survey, Onne jetty", "HK-4419", "+2348012345678", "NGN 49,600,000", "harbor light ltd", "paid ref 88"]) {
    assert.throws(() => assertContentFree({ counts: { x: leak } }), /plain word/, leak);
  }
  assert.throws(() => assertContentFree({ "Chinedu Okoro": 1 }), /field name/);
  assert.throws(() => assertContentFree({ n: Number.NaN }), /finite/);
});
