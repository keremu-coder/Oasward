begin;
set search_path=core,t,public;
do $$
declare co jsonb:=t.company('Dispatch claim'); tn uuid:=(co->>'tenant')::uuid; sys uuid:=(co->>'system')::uuid; sender uuid:=(co->>'finance')::uuid; own uuid:=(co->>'owner')::uuid; p uuid:=gen_random_uuid();
begin
 perform core.use_tenant(tn);
 set local session_replication_role=replica;
 insert into core.payments(id,tenant_id,invoice_id,order_id,supplier_id,bank_account_id,amount_minor,currency,state,requested_by,approved_by)
 values(p,tn,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),10000,'NGN','INSTRUCTED',own,(co->>'director')::uuid);
 set local session_replication_role=origin;
 perform t.expect_error(format('select core.claim_bank_dispatch(%L,%L,%L,%L)',tn,sys,p,own),'separation_of_duties');
 perform t.eq(core.claim_bank_dispatch(tn,sys,p,sender),true,'first transfer claim');
 perform t.eq(core.claim_bank_dispatch(tn,sys,p,sender),false,'duplicate transfer claim');
 perform t.eq((select count(*) from core.bank_dispatches where payment_id=p),1::bigint,'one durable claim');
 perform t.expect_error(format('delete from core.bank_dispatches where payment_id=%L',p),'append');
end $$;
rollback;
