#!/usr/bin/env bash
# Database load test of the payment path. Builds a throwaway database from the migrations, prepares committed invoices (each with its full
# order, delivery, evidence and match chain), then runs the payment lifecycle on them with pgbench:
#   request -> owner approval -> instruction -> submit to bank, one invoice per transaction, at 1 client and at many clients.
# Scenario "spread" uses several companies, "one" puts every client on one company (which Oasward serialises on purpose).
# Afterwards it checks the books: exactly one payment per invoice, every payment SUBMITTED, every audit chain still verifies.
# This measures the database functions on this machine. It is not production capacity: no network, no web tier, no hosted-database limits.
# Needs PGHOST/PGUSER (superuser) and pgbench. Env: TENANTS (default 6), PER (invoices per company, default 40), CLIENTS (default 8).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; name="oasward_load_$$"; TEN="${TENANTS:-6}"; PER="${PER:-40}"; CLI="${CLIENTS:-8}"
trap 'dropdb --if-exists "$name" >/dev/null 2>&1 || true' EXIT
createdb "$name"; export PGDATABASE="$name"
for f in "$here"/../core/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -f "$here/../tests/00_helpers.sql" >/dev/null
awk '/^create function t.invoice_for/{p=1} p{print} p && /^end \$\$;/{exit}' "$here/../tests/41_bank_callbacks.sql" | psql -v ON_ERROR_STOP=1 -q >/dev/null
psql -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
create table public.loadq (id bigserial primary key, grp text not null, tn uuid, own uuid, dir uuid, fin uuid, sys uuid, inv uuid);
SQL
echo "preparing $((TEN + 1)) companies x $PER invoices (committed); $TEN for the spread run and one for the one-company run..."
t0=$(date +%s)
for c in $(seq 0 "$TEN"); do   # company 0 is kept apart for the one-company run
psql -v ON_ERROR_STOP=1 -q <<SQL >/dev/null
do \$\$
declare a jsonb := t.company('Load $c'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; proc uuid := (a->>'procurement')::uuid;
  fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv uuid; i int;
begin
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 100000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Load Supplies $c Ltd', 'RC-$c', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '10' || lpad($c::text, 8, '0'), 'LOAD SUPPLIES $c LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/lb$c.pdf', sha256('lb$c'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c'); perform core.declare_interest(tn, dir, s, 'none', '', 'c'); perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  for i in 1..$PER loop
    inv := t.invoice_for(a, s, b, 'L$c-' || i, 10, 580000000, '10' || lpad($c::text, 8, '0'));
    insert into public.loadq (grp, tn, own, dir, fin, sys, inv) values ('c$c', tn, own, dir, fin, sysid, inv);
  end loop;
end \$\$;
SQL
done
echo "prepared in $(( $(date +%s) - t0 )) s: $(psql -At -c 'select count(*) from public.loadq') invoices"
psql -q -c "create table public.loadq_one as select * from public.loadq where grp = 'c0'; create table public.loadq_spread as select * from public.loadq where grp <> 'c0'; alter table public.loadq_one add primary key (id); alter table public.loadq_spread add primary key (id);" >/dev/null
cat > "$here/.load.pgb" <<'PGB'
BEGIN;
WITH c AS (SELECT id FROM public.:tbl ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) DELETE FROM public.:tbl q USING c WHERE q.id = c.id RETURNING quote_literal(q.tn::text) AS tn, quote_literal(q.own::text) AS own, quote_literal(q.dir::text) AS dir, quote_literal(q.fin::text) AS fin, quote_literal(q.sys::text) AS sys, quote_literal(q.inv::text) AS inv, q.id AS qid \gset
SELECT core.use_tenant(:tn::uuid);
SELECT (core.request_payment(:tn::uuid, :dir::uuid, :inv::uuid, 'load')->>'payment') AS pay \gset
SELECT core.approve_payment(:tn::uuid, :own::uuid, ':pay'::uuid, 'goods verified and invoice matched', 'load');
SELECT core.instruct_payment(:tn::uuid, :fin::uuid, ':pay'::uuid, 'load');
SELECT core.submit_payment_to_bank(:tn::uuid, :sys::uuid, ':pay'::uuid, 'LOAD-' || :qid, 'load', :fin::uuid);
COMMIT;
PGB
run() { # label table clients transactions
  echo; echo "== $1: $3 client(s), $4 payments through request, approval, instruction and bank submission"
  pgbench -n -f "$here/.load.pgb" -D tbl="$2" -c "$3" -j "$3" -t "$(( $4 / $3 ))" 2>&1 | grep -E "transactions actually|latency average|tps =|failed|aborted|ERROR|error" | head -8 || true
}
total=$(( TEN * PER ))
run "spread over $TEN companies" loadq_spread 1 "$PER"
# refill: the single-client run consumed some rows of loadq_spread; use the rest for the many-client run
left=$(psql -At -c "select count(*) from public.loadq_spread"); 
run "spread over $TEN companies" loadq_spread "$CLI" "$(( left / CLI * CLI ))"
run "all on ONE company" loadq_one "$CLI" "$(( PER / CLI * CLI ))"
echo
echo "== Books check"
psql -v ON_ERROR_STOP=1 -At <<'SQL'
select 'payments=' || count(*) || ' submitted=' || count(*) filter (where state = 'SUBMITTED') || ' invoices_with_payment=' || count(distinct invoice_id) from core.payments;
select 'invoices_with_more_than_one_payment=' || count(*) from (select invoice_id from core.payments group by invoice_id having count(*) > 1) x;
select 'duplicate_bank_references=' || count(*) from (select tenant_id, bank_reference from core.payments where bank_reference is not null group by 1, 2 having count(*) > 1) x;
select 'broken_audit_chains=' || count(*) from (select core.verify_audit_chain(id) r from core.organizations) s where r is not null;
SQL
bad=$(psql -At -c "select (select count(*) from (select invoice_id from core.payments group by invoice_id having count(*) > 1) x) + (select count(*) from (select core.verify_audit_chain(id) r from core.organizations) s where r is not null) + (select count(*) from core.payments where state <> 'SUBMITTED')")
rm -f "$here/.load.pgb"
[ "$bad" = "0" ] && echo "ok   load: books consistent after concurrent payments" || { echo "FAIL load: books inconsistent ($bad problems)"; exit 1; }
