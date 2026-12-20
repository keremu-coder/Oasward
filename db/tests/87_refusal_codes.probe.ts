// Run by 87_refusal_codes.sh against a throwaway database. Uses the real pg driver, so errors carry the SQLSTATE the application really sees.
import assert from "node:assert/strict";
import { Client } from "pg";
import { isSecurityRefusal, reasonCode } from "../../lib/securityaudit.server";
import { plainCause } from "../../lib/shadow.server";
import { sayWhy } from "../../lib/payables.server";

const [tenant, owner] = [process.argv[2], process.argv[3]];

async function refusal(client: Client, sql: string, values: unknown[]): Promise<unknown> {
  await client.query("begin isolation level read committed");
  await client.query("select core.use_tenant($1::uuid)", [tenant]);
  try {
    await client.query(sql, values);
  } catch (error) {
    await client.query("rollback");
    return error;
  }
  await client.query("rollback");
  throw new Error("the statement was not refused: " + sql);
}

(async () => {
  const client = new Client();
  await client.connect();
  // A. A frozen payment step. The driver reports the generic SQLSTATE; the application must still know what was refused.
  const frozen = await refusal(client, "select core.assert_not_frozen($1::uuid, 'a payment')", [tenant]);
  assert.equal((frozen as { code?: string }).code, "P0001", "the real driver reports SQLSTATE P0001 for a deliberate refusal");
  assert.equal(plainCause(frozen), "payment_frozen");
  assert.equal(isSecurityRefusal(frozen), true, "a frozen payment step is a security refusal");
  assert.match(sayWhy(frozen), /Payments are frozen/);
  // B. No permission.
  const denied = await refusal(client, "select * from core.security_attempts_for($1::uuid, gen_random_uuid())", [tenant]);
  assert.equal(plainCause(denied), "permission_denied");
  assert.equal(isSecurityRefusal(denied), true);
  // C. A database error that is not one of our refusals keeps its code and is not a security refusal.
  const other = await refusal(client, "select 1/0", []);
  assert.equal(plainCause(other), "22012");
  assert.equal(isSecurityRefusal(other), false);
  // D. Durable after the rollback: the record is written in a NEW transaction, from the real error.
  await client.query("begin isolation level read committed");
  await client.query("select core.use_tenant($1::uuid)", [tenant]);
  const wrote = await client.query("select core.record_security_attempt($1::uuid,$2::uuid,$3,'payment.release_refused','payment',$4,'refused',$5) as written", [tenant, owner, "owner", "pay-87", reasonCode(frozen)]);
  await client.query("commit");
  assert.equal(wrote.rows[0].written, true);
  const stored = await client.query("select reason_code from core.security_attempts where tenant_id = $1::uuid and subject_ref = 'pay-87'", [tenant]);
  assert.deepEqual(stored.rows.map((r) => r.reason_code), ["payment_frozen"], "the stored reason is the real cause, not P0001");
  await client.end();
  console.log("87 probe ok");
})().catch((error) => { console.error(error); process.exit(1); });
