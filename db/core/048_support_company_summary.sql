-- Oasward core, step 48: the first and only staff read of customer data, behind the customer's consent.
-- Not applied to production. Additive to 044-047.
--
-- Staff do not name a grant or an operator. They give a session, a company and a scope. The function finds the
-- operator from the session, finds the company's open grant for that scope, and calls the 044 gate. Only when the
-- gate returns true does it read anything. A refusal returns null and the gate has already written the denial
-- to the company's audit trail. What it reads is counts and yes/no answers. It never returns a record, a name,
-- an amount or any customer text.

set role oasward_core;
set search_path = core, pg_temp;

create function core.support_company_summary(
  p_tenant uuid, p_session uuid, p_token_hash bytea, p_scope text, p_purpose text, p_correlation text
) returns jsonb
language plpgsql security definer set search_path = core, pg_temp as $$
declare op uuid; g uuid; ok boolean; out jsonb;
begin
  if p_tenant is null then return null; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
  if not exists (select 1 from organizations where id = p_tenant) then return null; end if;

  select s.operator_id into op from support_operator_sessions s where s.id = p_session and s.token_hash = p_token_hash;
  select x.id into g from support_grants x
   where x.tenant_id = p_tenant and x.scope = p_scope and x.revoked_at is null and x.starts_at <= now() and x.expires_at > now()
   order by x.expires_at desc limit 1;

  ok := core.authorize_support_access(p_tenant, op, p_session, p_token_hash, g, p_scope, p_purpose, p_correlation);
  if not ok then return null; end if;

  if p_scope = 'diagnostics' then
    select jsonb_build_object(
      'scope', 'diagnostics',
      'audit_events', (select count(*) from audit_events where tenant_id = p_tenant),
      'audit_chain_intact', core.verify_audit_chain(p_tenant) is null,
      'open_holds', (select count(*) from critical_holds where tenant_id = p_tenant and state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED'))
    ) into out;
  else
    select jsonb_build_object(
      'scope', 'read_summary',
      'active_members', (select count(*) from memberships where tenant_id = p_tenant and status = 'active'),
      'holds_by_state', coalesce((select jsonb_object_agg(state, n) from (select state, count(*) n from critical_holds where tenant_id = p_tenant group by state) h), '{}'::jsonb)
    ) into out;
  end if;
  return out;
end $$;

revoke all on function core.support_company_summary(uuid,uuid,bytea,text,text,text)
  from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
grant execute on function core.support_company_summary(uuid,uuid,bytea,text,text,text) to oasward_support_auth;

reset role;
