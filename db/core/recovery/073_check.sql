-- Has migration 073 completed? One row per object it creates or changes. 'complete' is true only when every row is ok.
-- Read-only. Safe to run on any database (including a persistent one) because it only reads the catalogs.
with checks(name, ok) as (values
  ('migration 071 table payment_freezes present', to_regclass('core.payment_freezes') is not null),
  ('migration 071 has its five guard triggers', (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard') and not t.tgisinternal and c.relnamespace = 'core'::regnamespace) = 5),
  ('step_up_events.action column', exists (select 1 from information_schema.columns where table_schema='core' and table_name='step_up_events' and column_name='action')),
  ('trigger step_up_action_guard', exists (select 1 from pg_trigger t where t.tgname='step_up_action_guard' and t.tgrelid='core.step_up_events'::regclass and not t.tgisinternal)),
  ('function step_up_action_guard()', to_regprocedure('core.step_up_action_guard()') is not null),
  ('function record_step_up_for(uuid,uuid,text,text)', to_regprocedure('core.record_step_up_for(uuid,uuid,text,text)') is not null),
  ('function set_payment_freeze(6 arguments)', to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)') is not null),
  ('old 5-argument set_payment_freeze is gone', to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text)') is null),
  ('table totp_steps_used', to_regclass('core.totp_steps_used') is not null),
  ('table step_up_spend_ctx', to_regclass('core.step_up_spend_ctx') is not null),
  ('step_up_spend_ctx has no grants for the application or auth login', to_regclass('core.step_up_spend_ctx') is not null and not has_table_privilege('oasward_app', 'core.step_up_spend_ctx', 'select,insert,update,delete') and not has_table_privilege('oasward_auth', 'core.step_up_spend_ctx', 'select,insert,update,delete')),
  ('totp_steps_used row security on', coalesce((select relrowsecurity from pg_class where oid = to_regclass('core.totp_steps_used')), false)),
  ('function claim_totp_step(text,bigint)', to_regprocedure('core.claim_totp_step(text,bigint)') is not null)
)
select name, ok, bool_and(ok) over () as complete from checks order by name;
