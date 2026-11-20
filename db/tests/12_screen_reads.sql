-- Every table the screens read must be readable by the app login (this caught a missing grant on interest_declarations).
do $$
declare t text;
begin
  foreach t in array array['suppliers','supplier_bank_accounts','evidence_objects','interest_declarations','identities','budgets','requisitions','quotations','purchase_orders','deliveries','invoices','payments','legacy_people'] loop
    if to_regclass('core.' || t) is null then continue; end if;
    if not has_table_privilege('oasward_app', 'core.' || t, 'select') then raise exception 'app login cannot read core.%', t; end if;
    if has_table_privilege('oasward_app', 'core.' || t, 'insert,update,delete') then raise exception 'app login can write core.%', t; end if;
  end loop;
end $$;
