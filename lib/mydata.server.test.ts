import assert from "node:assert/strict";
import { test } from "node:test";
import { HIDDEN_KEY, rowsSql, SCAN_SQL } from "./mydata.server";

test("secrets, hashes, account numbers and file locations are hidden by key name", () => {
  const re = new RegExp(HIDDEN_KEY);
  for (const k of ["hash", "prev_hash", "key_hash", "secret_hash", "token_hash", "account_no", "confirmed_account_no", "storage_ref", "signature", "public_key"]) assert.ok(re.test(k), k);
  for (const k of ["id", "requested_by", "decided_by", "created_at", "amount", "status", "role"]) assert.ok(!re.test(k), k);
});

test("the row query takes the person as a parameter and only safe names", () => {
  const sql = rowsSql("payments", ["requested_by", "approved_by"]);
  assert.match(sql, /t\.requested_by = \$1::uuid or t\.approved_by = \$1::uuid/);
  assert.match(sql, /limit 5000/);
  assert.throws(() => rowsSql("payments; drop table x", ["a"]));
  assert.throws(() => rowsSql("payments", ["a or 1=1"]));
  assert.throws(() => rowsSql("payments", []));
});

test("the schema scan looks only at uuid columns in the core schema", () => {
  assert.match(SCAN_SQL, /nspname = 'core'/);
  assert.match(SCAN_SQL, /'uuid'::regtype/);
});
