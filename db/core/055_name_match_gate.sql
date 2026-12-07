-- Oasward core, step 55: the name on the bank letter has to match the account and the supplier before an account is verified.
--
-- Until now the account name was typed by the person who proposed the account, and the verifier checked a bank letter without saying what name it
-- showed. A lone insider could type the supplier's name against their own account and nothing compared the three. The new verify_bank_account
-- takes the name as printed on the bank letter, typed by the verifier, and refuses unless that name matches BOTH the account name on file and the
-- supplier's name. A real difference (a trading name against a registered name) needs a written exception of at least 20 characters, which is
-- recorded in the audit line and shown with the supplier. The five-argument form can no longer be called by the app, so the rule cannot be skipped.
-- Two names match when, after removing punctuation and endings like Ltd or Limited, they have the same words, or the shorter one has at least two
-- words and every one of them is in the longer one, which has no more than twice as many. One-word names must be identical.
-- Applied to production only with the founder's approval. The grants run as the function owner (oasward_core), before `reset role`.

set role oasward_core;

create function core.name_tokens(n text) returns text[] language sql immutable set search_path = core, pg_temp as
$$ select coalesce(array_agg(distinct t order by t), '{}'::text[])
     from unnest(regexp_split_to_array(btrim(regexp_replace(lower(coalesce(n, '')), '[^a-z0-9]+', ' ', 'g')), ' ')) t
    where t <> '' and t not in ('ltd', 'limited', 'nig', 'nigeria', 'enterprises', 'enterprise', 'company', 'co', 'plc', 'and') $$;

create function core.name_match(a text, b text) returns boolean language sql immutable set search_path = core, pg_temp as
$$ select case
     when cardinality(s.x) = 0 or cardinality(s.y) = 0 then false
     when s.x = s.y then true
     else coalesce(cardinality(array(select unnest(s.x) intersect select unnest(s.y))), 0) = least(cardinality(s.x), cardinality(s.y))
          and least(cardinality(s.x), cardinality(s.y)) >= 2
          and least(cardinality(s.x), cardinality(s.y)) * 2 >= greatest(cardinality(s.x), cardinality(s.y))
   end
   from (select core.name_tokens(a) as x, core.name_tokens(b) as y) s $$;

create function core.verify_bank_account(p_tenant uuid, p_actor uuid, p_account uuid, p_evidence uuid, p_correlation text, p_letter_name text, p_exception text)
returns void language plpgsql security definer set search_path = core, pg_temp as $$
declare a supplier_bank_accounts; e evidence_objects; s_name text; clean boolean; why text := btrim(coalesce(p_exception, ''));
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.verify') then raise exception 'permission_denied: supplier.verify'; end if;
  select * into a from supplier_bank_accounts where id = p_account and tenant_id = p_tenant for update;
  if not found then raise exception 'account_not_found'; end if;
  if a.status <> 'proposed' then raise exception 'account_not_proposed: this account is %', a.status; end if;
  if a.proposed_by = p_actor then raise exception 'separation_of_duties: the person who proposed a bank account cannot verify it'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('bank_confirmation', 'independent_confirmation')
     or e.subject_type <> 'supplier_bank_account' or e.subject_ref <> p_account::text then
    raise exception 'independent_evidence_required: accepted bank confirmation for this account is needed';
  end if;
  if e.submitted_by = a.proposed_by then raise exception 'independent_evidence_required: the evidence cannot come from the person who proposed the account'; end if;
  if cardinality(core.name_tokens(p_letter_name)) = 0 then raise exception 'letter_name_required: type the name printed on the bank letter'; end if;
  select name into s_name from suppliers where id = a.supplier_id and tenant_id = p_tenant;
  clean := core.name_match(p_letter_name, a.account_name) and core.name_match(p_letter_name, s_name);
  if not clean then
    if length(why) < 20 then
      raise exception 'name_mismatch: the name on the bank letter does not match the account name and the supplier name. A written reason of at least 20 characters is needed to go on';
    end if;
    perform core.log(p_tenant, p_actor, 'bank_account.name_exception', 'bank_account', p_account::text,
      jsonb_build_object('supplier', a.supplier_id, 'letter_name', left(btrim(p_letter_name), 120), 'account_name', left(a.account_name, 120), 'supplier_name', left(s_name, 120), 'reason', left(why, 300)), p_correlation, array[p_evidence]);
  end if;
  update supplier_bank_accounts set status = 'superseded' where supplier_id = a.supplier_id and status = 'verified';
  update supplier_bank_accounts set status = 'verified', verified_by = p_actor, verification_evidence = p_evidence, verified_at = now() where id = p_account;
  perform core.log(p_tenant, p_actor, 'bank_account.verified', 'bank_account', p_account::text,
    jsonb_build_object('supplier', a.supplier_id, 'last4', core.acct_last4(a.account_no), 'letter_name', left(btrim(p_letter_name), 120), 'name_checked', clean), p_correlation, array[p_evidence]);
  perform core.emit(p_tenant, 'bank_account.changed', 'bank-account-' || p_account::text, jsonb_build_object('supplier', a.supplier_id));
end $$;

revoke all on function core.name_tokens(text), core.name_match(text, text), core.verify_bank_account(uuid, uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.verify_bank_account(uuid, uuid, uuid, uuid, text, text, text) to oasward_app;
-- The five-argument form never saw the name on the letter. The app may no longer call it.
revoke execute on function core.verify_bank_account(uuid, uuid, uuid, uuid, text) from oasward_app;

reset role;
