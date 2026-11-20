-- Oasward core, step 11: cooling-off and second-owner check on very large releases.
-- Assume the owner's phone or sign-in is taken. A held payment of NGN 20,000,000 or more (policy large_release_minor) is no longer
-- released in one step. The first release only REQUESTS it: the hold becomes RELEASE_PENDING and nothing can be approved against it.
-- After release_delay_hours (default 24) the release can be completed, with fresh authentication. If the company has two or more active
-- owners, a DIFFERENT owner must complete it. Any active owner can cancel a pending release at any time, so a stolen sign-in has a day to be caught.
-- Applies only to payments held in this database (not to copies of the live book).

set role oasward_core;
set search_path = core, pg_temp;

alter table procurement_policy
  add column large_release_minor bigint not null default 2000000000 check (large_release_minor > 0),
  add column release_delay_hours int not null default 24 check (release_delay_hours between 1 and 168);

alter table critical_holds drop constraint critical_holds_state_check;
alter table critical_holds add constraint critical_holds_state_check
  check (state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED', 'RELEASE_PENDING', 'RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED'));
alter table critical_holds add column release_after timestamptz, add column release_requested_by uuid references identities(id);

create or replace function core.hold_guard() returns trigger
language plpgsql
as $$
begin
  if (new.id, new.tenant_id, new.legal_entity_id, new.subject_type, new.subject_ref, new.amount_minor, new.currency, new.severity, new.reason, new.required_evidence_types, new.raised_by, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.legal_entity_id, old.subject_type, old.subject_ref, old.amount_minor, old.currency, old.severity, old.reason, old.required_evidence_types, old.raised_by, old.created_at) then
    raise exception 'hold_immutable: the facts of a hold cannot be changed';
  end if;
  if old.state in ('RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED') and new.state is distinct from old.state then
    raise exception 'hold_closed: a closed hold does not reopen';
  end if;
  if old.severity = 'critical' and new.state in ('RELEASE_PENDING', 'RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED')
     and new.state is distinct from old.state
     and coalesce(current_setting('core.owner_decision', true), '') <> 'on' then
    raise exception 'owner_authority_required: a critical hold is closed only by the owner decision function';
  end if;
  return new;
end $$;

create or replace function core.release_hold(p_tenant uuid, p_hold uuid, p_actor uuid, p_decision text, p_reason text, p_step_up uuid, p_idempotency_key text, p_override boolean, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h critical_holds; d hold_decisions; auth uuid; su step_up_events; missing text[] := '{}'; kind text; new_state text; overridden boolean := false; pol procurement_policy; after_ts timestamptz;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('release', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, in at least 10 characters'; end if;
  if length(coalesce(p_idempotency_key, '')) < 8 then raise exception 'idempotency_key_required'; end if;

  select * into h from critical_holds where id = p_hold and tenant_id = p_tenant for update;
  if not found then raise exception 'hold_not_found'; end if;

  select * into d from hold_decisions where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then
    if d.hold_id = p_hold and d.decided_by = p_actor and d.decision = p_decision then
      return jsonb_build_object('replayed', true, 'hold_id', p_hold, 'state', h.state);
    end if;
    raise exception 'idempotency_key_reused: this key belongs to a different decision';
  end if;

  auth := core.active_authority(p_tenant, p_actor, h.legal_entity_id);
  if auth is null then raise exception 'owner_authority_required: only an active owner authority can decide a critical hold'; end if;

  if h.state not in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED') then raise exception 'hold_not_open: this hold is already %', h.state; end if;

  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then decide';
  end if;

  if p_decision = 'release' then
    select coalesce(array_agg(t), '{}') into missing from unnest(h.required_evidence_types) as t
      where not exists (select 1 from evidence_objects e where e.tenant_id = p_tenant and e.subject_type = h.subject_type and e.subject_ref = h.subject_ref
                        and e.evidence_type = t and e.state = 'ACCEPTED');
    if coalesce(array_length(missing, 1), 0) > 0 then
      if not coalesce(p_override, false) then
        raise exception 'policy_conditions_unmet: accepted evidence is missing: %', array_to_string(missing, ', ');
      end if;
      overridden := true;
    end if;

    -- A very large payment held in this database is only REQUESTED for release now; it can be completed after the cooling-off period.
    pol := core.policy_of(p_tenant);
    if h.subject_type = 'payment' and h.amount_minor >= pol.large_release_minor
       and exists (select 1 from payments y where y.tenant_id = p_tenant and y.id::text = h.subject_ref) then
      after_ts := now() + make_interval(hours => pol.release_delay_hours);
      perform set_config('core.owner_decision', 'on', true);
      update critical_holds set state = 'RELEASE_PENDING', version = version + 1, release_after = after_ts, release_requested_by = p_actor where id = p_hold;
      perform set_config('core.owner_decision', 'off', true);
      update step_up_events set consumed_at = now() where id = p_step_up;
      perform core.log(p_tenant, p_actor, 'hold.release_requested', 'hold', p_hold::text,
        jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'currency', h.currency, 'release_after', after_ts), p_correlation);
      perform core.emit(p_tenant, 'hold.release_requested', 'hold-release-requested-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'release_after', after_ts));
      return jsonb_build_object('replayed', false, 'hold_id', p_hold, 'state', 'RELEASE_PENDING', 'release_after', after_ts);
    end if;
  end if;

  new_state := case p_decision when 'release' then 'RELEASED_BY_OWNER' else 'REJECTED_BY_OWNER' end;
  perform set_config('core.owner_decision', 'on', true);
  update critical_holds set state = new_state, version = version + 1, decided_at = now() where id = p_hold;
  perform set_config('core.owner_decision', 'off', true);
  insert into hold_decisions (tenant_id, hold_id, decision, override_policy, decided_by, authority_id, step_up_id, reason, idempotency_key)
  values (p_tenant, p_hold, p_decision, overridden, p_actor, auth, p_step_up, p_reason, p_idempotency_key);
  update step_up_events set consumed_at = now() where id = p_step_up;

  kind := case when overridden then 'hold.release.override' else 'hold.' || p_decision end;
  perform core.log(p_tenant, p_actor, kind, 'hold', p_hold::text,
    jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'currency', h.currency, 'authority', auth, 'missing_evidence', missing, 'override', overridden), p_correlation);
  perform core.emit(p_tenant, 'hold.decided', 'hold-decided-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'decision', p_decision, 'state', new_state));
  return jsonb_build_object('replayed', false, 'hold_id', p_hold, 'state', new_state);
end $$;

-- Completes a pending release: after the cooling-off period, with fresh authentication, and by a different owner when there are two or more.
create function core.finish_release(p_tenant uuid, p_hold uuid, p_actor uuid, p_reason text, p_step_up uuid, p_idempotency_key text, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h critical_holds; auth uuid; su step_up_events; owners int;
begin
  perform core.need_context(p_tenant);
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, in at least 10 characters'; end if;
  if length(coalesce(p_idempotency_key, '')) < 8 then raise exception 'idempotency_key_required'; end if;
  select * into h from critical_holds where id = p_hold and tenant_id = p_tenant for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.state <> 'RELEASE_PENDING' then raise exception 'hold_not_pending: this hold is %', h.state; end if;
  auth := core.active_authority(p_tenant, p_actor, h.legal_entity_id);
  if auth is null then raise exception 'owner_authority_required: only an active owner authority can complete a release'; end if;
  if now() < h.release_after then raise exception 'cooling_off: this release can be completed after %', to_char(h.release_after at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'); end if;
  select count(distinct identity_id) into owners from owner_authorities
    where tenant_id = p_tenant and revoked_at is null and valid_from <= now() and (valid_to is null or valid_to > now());
  if owners >= 2 and p_actor = h.release_requested_by then raise exception 'second_owner_required: a different owner must complete this release'; end if;
  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then decide';
  end if;
  perform set_config('core.owner_decision', 'on', true);
  update critical_holds set state = 'RELEASED_BY_OWNER', version = version + 1, decided_at = now() where id = p_hold;
  perform set_config('core.owner_decision', 'off', true);
  insert into hold_decisions (tenant_id, hold_id, decision, override_policy, decided_by, authority_id, step_up_id, reason, idempotency_key)
  values (p_tenant, p_hold, 'release', false, p_actor, auth, p_step_up, p_reason, p_idempotency_key);
  update step_up_events set consumed_at = now() where id = p_step_up;
  perform core.log(p_tenant, p_actor, 'hold.release_completed', 'hold', p_hold::text,
    jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'requested_by', h.release_requested_by, 'authority', auth), p_correlation);
  perform core.emit(p_tenant, 'hold.decided', 'hold-decided-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'decision', 'release', 'state', 'RELEASED_BY_OWNER'));
  return jsonb_build_object('hold_id', p_hold, 'state', 'RELEASED_BY_OWNER');
end $$;

-- Any active owner can stop a pending release at any time. The hold goes back to open; nothing was paid.
create function core.cancel_release(p_tenant uuid, p_hold uuid, p_actor uuid, p_reason text, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h critical_holds;
begin
  perform core.need_context(p_tenant);
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, in at least 10 characters'; end if;
  select * into h from critical_holds where id = p_hold and tenant_id = p_tenant for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.state <> 'RELEASE_PENDING' then raise exception 'hold_not_pending: this hold is %', h.state; end if;
  if core.active_authority(p_tenant, p_actor, h.legal_entity_id) is null then raise exception 'owner_authority_required: only an active owner authority can cancel a release'; end if;
  perform set_config('core.owner_decision', 'on', true);
  update critical_holds set state = 'ACTIVE', version = version + 1, release_after = null, release_requested_by = null where id = p_hold;
  perform set_config('core.owner_decision', 'off', true);
  perform core.log(p_tenant, p_actor, 'hold.release_cancelled', 'hold', p_hold::text, jsonb_build_object('reason', p_reason, 'requested_by', h.release_requested_by), p_correlation);
  perform core.emit(p_tenant, 'hold.release_cancelled', 'hold-release-cancelled-' || p_hold::text || '-' || h.version::text, jsonb_build_object('hold_id', p_hold));
  return jsonb_build_object('hold_id', p_hold, 'state', 'ACTIVE');
end $$;

reset role;
revoke all on function core.finish_release(uuid, uuid, uuid, text, uuid, text, text), core.cancel_release(uuid, uuid, uuid, text, text) from public;
grant execute on function core.finish_release(uuid, uuid, uuid, text, uuid, text, text), core.cancel_release(uuid, uuid, uuid, text, text) to oasward_app;
