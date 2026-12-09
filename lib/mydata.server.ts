// A person's own data in one company: everything the core database holds that points at their identity (their seat, what they did, what they asked for, approved, recorded).
// Read only, and only the caller's own identity. Secrets, hashes, bank account numbers and stored file locations are never included.
import { withTenant } from "./core.server";
import type { Owner } from "./support.server";

const ROWS_PER_TABLE = 5000;

/** Columns that can point at a person. Found from the live schema, so a new table is covered without a code change. */
export const SCAN_SQL = `select c.relname as table_name, array_agg(a.attname::text order by a.attnum) as columns
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'core' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    and a.atttypid = 'uuid'::regtype
    and (a.attname in ('actor', 'identity_id') or a.attname like '%\\_by')
  group by c.relname order by c.relname`;

/** Keys that are never handed out. */
export const HIDDEN_KEY = "(^|_)(hash|signature|public_key|account_no|storage_ref|secret|token)$|_hash$|_account_no$";

const IDENT = /^[a-z_][a-z0-9_]*$/;

export function rowsSql(table: string, columns: string[]): string {
  if (!IDENT.test(table) || columns.length === 0 || !columns.every((c) => IDENT.test(c))) throw new Error("unsafe name");
  const where = columns.map((c) => `t.${c} = $1::uuid`).join(" or ");
  return `select (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(to_jsonb(t)) as e(k, v) where k !~ '${HIDDEN_KEY}') as r
    from core.${table} t where ${where} limit ${ROWS_PER_TABLE}`;
}

export async function myData(company: Owner, identity: string): Promise<{ exportedAt: string; company: string; tables: Record<string, unknown[]>; note: string }> {
  const tables: Record<string, unknown[]> = {};
  await withTenant(company.tenant, async (db) => {
    const scan = (await db.query(SCAN_SQL, [])).rows as { table_name: string; columns: string[] }[];
    for (const s of scan) {
      const rows = (await db.query(rowsSql(s.table_name, s.columns), [identity])).rows.map((row) => row.r);
      if (rows.length) tables[s.table_name] = rows;
    }
  });
  return {
    exportedAt: new Date().toISOString(), company: company.tenant, tables,
    note: `Records in this company that name you as the person who acted, asked, approved, recorded or held a seat. Hashes, secrets, bank account numbers and stored file locations are left out. At most ${ROWS_PER_TABLE} rows per table. Records that only mention you inside free text are not found by this export.`,
  };
}
