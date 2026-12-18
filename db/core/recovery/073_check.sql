-- Has migration 073 completed? One row per object it creates or changes. 'complete' is true only when every row is ok.
-- Read-only. Safe to run on any database (including a persistent one) because it only reads the catalogs.
with checks(name, ok) as (values
  ('step_up_events.action column', exists (select 1 from information_schema.columns where table_schema='core' and table_name='step_up_events' and column_name='action')),
  ('trigger step_up_action_guard', exists (select 1 from pg_trigger t where t.tgname='step_up_action_guard' and t.tgrelid='core.step_up_events'::regclass and not t.tgisinternal)),
  ('function step_up_action_guard()', to_regprocedure('core.step_up_action_guard()') is not null),
  ('function record_step_up_for(uuid,uuid,text,text)', to_regprocedure('core.record_step_up_for(uuid,uuid,text,text)') is not null),
  ('function set_payment_freeze(6 arguments)', to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)') is not null),
  ('old 5-argument set_payment_freeze is gone', to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text)') is null),
  ('table totp_steps_used', to_regclass('core.totp_steps_used') is not null),
  ('totp_steps_used row security on', coalesce((select relrowsecurity from pg_class where oid = to_regclass('core.totp_steps_used')), false)),
  ('function claim_totp_step(text,bigint)', to_regprocedure('core.claim_totp_step(text,bigint)') is not null)
)
select name, ok, bool_and(ok) over () as complete from checks order by name;
