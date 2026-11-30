-- Oasward core, step 37: how good are the findings? Read only.
-- A finding is a question. When a case about it is closed, the person who decided says confirmed, explained or no_action.
-- That is the only ground truth Oasward has, so this report counts it, rule by rule.
--   * Nothing is averaged across rules: a noisy rule cannot hide behind a good one.
--   * "share_confirmed" is the part of closed cases whose outcome was "confirmed". It is shown only when a rule has at least 5 closed cases,
--     because a share from fewer is not a measurement. It is not precision in the strict sense: an "explained" case may still have been
--     worth asking about, and a finding nobody opened a case for is not counted at all.
--   * Recall cannot be measured from live data: nobody knows the fraud that was never found. It is measured only on labelled test scenarios (db/tests/38).
--   * Cases still open for 14 days or more are counted per rule, so ignored findings show up.

create function core.detection_quality(p_tenant uuid, p_actor uuid) returns table (
  rule text, opened int, open_now int, open_14_days_or_more int, confirmed int, explained int, no_action int, share_confirmed numeric, median_days_to_close numeric, note text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select c.rule, count(*)::int,
    count(*) filter (where c.state = 'OPEN')::int,
    count(*) filter (where c.state = 'OPEN' and c.opened_at < now() - interval '14 days')::int,
    count(*) filter (where c.outcome = 'confirmed')::int,
    count(*) filter (where c.outcome = 'explained')::int,
    count(*) filter (where c.outcome = 'no_action')::int,
    case when count(*) filter (where c.state = 'CLOSED') >= 5
      then round(count(*) filter (where c.outcome = 'confirmed')::numeric / count(*) filter (where c.state = 'CLOSED'), 2) end,
    round((percentile_cont(0.5) within group (order by extract(epoch from c.closed_at - c.opened_at) / 86400) filter (where c.state = 'CLOSED'))::numeric, 1),
    case when count(*) filter (where c.state = 'CLOSED') < 5 then 'fewer than 5 closed cases: no share is shown' else 'share of closed cases confirmed; not strict precision' end
  from cases c where c.tenant_id = p_tenant group by c.rule order by c.rule;
end $$;
revoke all on function core.detection_quality(uuid, uuid) from public;
grant execute on function core.detection_quality(uuid, uuid) to oasward_app;
