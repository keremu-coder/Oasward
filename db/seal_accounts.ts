// Seals the bank account numbers already stored as plain digits (and can re-seal them under a new key).
//   Dry run (changes nothing):  SEAL_DATABASE_URL=... OASWARD_ACCOUNT_KEY=... npx tsx db/seal_accounts.ts
//   Apply:                      ... npx tsx db/seal_accounts.ts --apply
//   New key:                    OASWARD_ACCOUNT_KEY_OLD=<old> OASWARD_ACCOUNT_KEY=<new> ... --apply
// Use the database owner's URL: the payment records are write-protected for the app login, so a backfill needs the owner and
// runs with triggers off inside one transaction per table. TAKE A BACKUP FIRST. Safe to run twice; the second run finds nothing.
import pg from "pg";
import { openAccount, sealAccount } from "../lib/accounts.server";

const { Client } = pg;
const TARGETS: [string, string][] = [
  ["supplier_bank_accounts", "account_no"],
  ["invoices", "account_no"],
  ["workers", "account_number"],
  ["casual_workers", "account_number"],
  ["payroll_lines", "account_number"],
  ["payments", "account_no"],
  ["payments", "confirmed_account_no"],
];

const PLAIN = /^[0-9]{10}$/;
const SEALED = /^v1\.[0-9]{4}\.[A-Za-z0-9_-]{40,80}$/;

async function main() {
  const url = process.env.SEAL_DATABASE_URL;
  if (!url) throw new Error("Set SEAL_DATABASE_URL to the database owner's connection string.");
  if (!process.env.OASWARD_ACCOUNT_KEY) throw new Error("Set OASWARD_ACCOUNT_KEY first. Without it nothing can be sealed.");
  const rotate = Boolean(process.env.OASWARD_ACCOUNT_KEY_OLD);
  const apply = process.argv.includes("--apply");
  const client = new Client({ connectionString: url, ssl: process.env.SEAL_SSL === "off" ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  let total = 0;
  try {
    for (const [table, column] of TARGETS) {
      const found = await client.query(`select id, tenant_id, ${column} as value from core.${table} where ${column} is not null`);
      const todo = found.rows.filter((row) => (rotate ? SEALED.test(row.value) : PLAIN.test(row.value)));
      if (!apply) {
        console.log(`${table}.${column}: ${todo.length} to seal (dry run)`);
        total += todo.length;
        continue;
      }
      await client.query("begin");
      try {
        await client.query("set local session_replication_role = replica");
        for (const row of todo) {
          const digits = rotate ? openAccount(row.tenant_id, row.value, "OASWARD_ACCOUNT_KEY_OLD") : row.value;
          const next = sealAccount(row.tenant_id, digits);
          if (next === digits) throw new Error("The key is not usable, nothing was sealed.");
          if (openAccount(row.tenant_id, next) !== digits) throw new Error("A sealed value did not open to the same number. Stopped.");
          const done = await client.query(`update core.${table} set ${column} = $1 where id = $2 and ${column} = $3`, [next, row.id, row.value]);
          if (done.rowCount !== 1) throw new Error(`${table} ${row.id} changed while sealing. Stopped.`);
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      console.log(`${table}.${column}: sealed ${todo.length}`);
      total += todo.length;
    }
    if (apply && !rotate) {
      let left = 0;
      for (const [table, column] of TARGETS) left += Number((await client.query(`select count(*) from core.${table} where ${column} ~ '^[0-9]{10}$'`)).rows[0].count);
      console.log(left === 0 ? "No plain account numbers are left." : `WARNING: ${left} plain account numbers are still stored.`);
      if (left) process.exitCode = 1;
    }
    console.log(apply ? `Done. ${total} values changed.` : `Dry run: ${total} values would change. Add --apply to do it.`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
