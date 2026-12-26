create table t.results(n serial primary key, workflow text, scenario text, expect text, actual text, verdict text);
grant all on t.results to oasward_app; grant usage on sequence t.results_n_seq to oasward_app;
-- p_expect: 'ALLOWED' or a substring the refusal message must contain. A refusal for any OTHER reason is a FAIL (wrong reason).
create function t.attack(p_wf text, p_scenario text, p_expect text, p_sql text, p_role text default null, p_keep boolean default false) returns void
language plpgsql as $$
declare msg text; res text;
begin
  begin
    if p_role is not null then execute 'set local role ' || p_role; end if;
    begin
      execute p_sql;
      if not p_keep then raise exception 'ATTACK_SUCCEEDED_THEN_UNDONE'; end if;
      res := 'ALLOWED';
    exception when others then
      get stacked diagnostics msg = message_text;
      if msg = 'ATTACK_SUCCEEDED_THEN_UNDONE' then res := 'ALLOWED'; else res := 'BLOCKED: ' || left(msg, 100); end if;
    end;
    reset role;
  end;
  insert into t.results(workflow, scenario, expect, actual, verdict)
    values (p_wf, p_scenario, p_expect, res,
      case when p_expect = 'ALLOWED' then (case when res = 'ALLOWED' then 'PASS' else 'FAIL' end)
           when res like 'BLOCKED: %' || p_expect || '%' then 'PASS'
           when res = 'ALLOWED' then 'FAIL (not blocked)' else 'FAIL (blocked for another reason)' end);
end $$;
grant execute on function t.attack(text,text,text,text,text,boolean) to oasward_app;
