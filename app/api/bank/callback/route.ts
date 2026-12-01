import { handleBankCallback, type Deps } from "@/lib/bank.callback.server";
import { withTenant, withoutTenant } from "@/lib/core.server";
import { sealAccount } from "@/lib/accounts.server";

// Open to the bank, not to people: it answers only a correctly signed, recent call from the configured provider.
const deps: Deps = {
  async record(a) {
    const r = await withoutTenant((db) => db.query("select core.record_bank_callback($1,$2,$3,$4,$5,$6::bigint) as out", [a.provider, a.eventId, a.bodyHash, a.reference, a.status, a.amountMinor]));
    return r.rows[0].out as never;
  },
  async apply(tenant, callback, account) {
    const sealed = /^[0-9]{10}$/.test(account) ? sealAccount(tenant, account) : "0000000000";
    const r = await withTenant(tenant, (db) => db.query("select core.apply_bank_callback($1::uuid,$2::uuid,$3) as out", [tenant, callback, sealed]));
    return String(r.rows[0].out);
  },
};

export async function POST(request: Request) {
  return handleBankCallback(request, process.env, deps);
}
