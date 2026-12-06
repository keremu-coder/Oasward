-- A committed reservation precedes live bank I/O; an uncertain transfer is never blindly resent.
set role oasward_core;
set search_path = core, pg_temp;
create table bank_dispatches (
 tenant_id uuid not null references organizations(id), payment_id uuid not null,
 actor_id uuid not null references identities(id), sender_id uuid not null references identities(id),
 claimed_at timestamptz not null default now(),
 primary key(tenant_id,payment_id), foreign key(payment_id,tenant_id) references payments(id,tenant_id)
);
grant select on bank_dispatches to oasward_app;
alter table bank_dispatches enable row level security;
alter table bank_dispatches force row level security;
create policy tenant_isolation on bank_dispatches using(tenant_id=core.current_tenant()) with check(tenant_id=core.current_tenant());
create trigger dispatch_no_update before update or delete on bank_dispatches for each row execute function core.refuse_change();
create function core.claim_bank_dispatch(t uuid,a uuid,pay uuid,sender uuid) returns boolean
language plpgsql security definer set search_path=core,pg_temp as $$
declare p payments; n int;
begin
 perform core.need_context(t);
 if not core.has_permission(t,a,'payment.submit') or not core.has_permission(t,sender,'payment.instruct') then raise exception 'permission_denied'; end if;
 select * into p from payments where id=pay and tenant_id=t for update;
 if not found or p.state<>'INSTRUCTED' then raise exception 'payment_out_of_order'; end if;
 if sender in(p.requested_by,p.approved_by) then raise exception 'separation_of_duties'; end if;
 insert into bank_dispatches(tenant_id,payment_id,actor_id,sender_id) values(t,pay,a,sender) on conflict do nothing;
 get diagnostics n=row_count;
 if n=1 then perform core.log(t,sender,'payment.dispatch_reserved','payment',pay::text,'{}'::jsonb,'bank-dispatch'); end if;
 return n=1;
end $$;
reset role;
revoke all on core.bank_dispatches from public,oasward_auth;
revoke all on function core.claim_bank_dispatch(uuid,uuid,uuid,uuid) from public;
grant execute on function core.claim_bank_dispatch(uuid,uuid,uuid,uuid) to oasward_app;
