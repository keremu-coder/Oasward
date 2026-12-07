-- Oasward core, step 57: the gate cannot mark a delivery arrived without a timestamped photo of the offloaded goods.
-- The photo is evidence: the gate person submits it, then passes its id into record_gate_entry. The database refuses arrival
-- when the evidence is missing, is for another delivery, was not taken by the gate person, or is the wrong kind of evidence.
-- Independent quantity verification still needs its own accepted count (step 5). This step only closes the empty-gate hole.
-- Applied to production only with the founder's approval.

set role oasward_core;
set search_path = core, pg_temp;

alter table deliveries add column if not exists gate_photo_evidence uuid references evidence_objects(id);

-- Drop the old form so callers must pass the photo. Tests and the app update in the same change.
drop function if exists core.record_gate_entry(uuid, uuid, uuid, text, text);

create function core.record_gate_entry(p_tenant uuid, p_actor uuid, p_delivery uuid, p_vehicle text, p_photo uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d deliveries; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'gate.record') then raise exception 'permission_denied: gate.record'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'AUTHORIZED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  if d.authorized_by = p_actor then raise exception 'separation_of_duties: the person who authorized a delivery cannot record its arrival'; end if;
  if length(btrim(coalesce(p_vehicle, ''))) < 3 then raise exception 'vehicle_required: record the vehicle or waybill'; end if;
  if p_photo is null then raise exception 'gate_photo_required: attach a timestamped photo of the offloaded goods'; end if;
  select * into e from evidence_objects where id = p_photo and tenant_id = p_tenant;
  if not found then raise exception 'gate_photo_required: attach a timestamped photo of the offloaded goods'; end if;
  if e.subject_type <> 'delivery' or e.subject_ref <> p_delivery::text then
    raise exception 'gate_photo_required: the photo must be for this delivery';
  end if;
  if e.evidence_type not in ('inspection', 'device_reading') then
    raise exception 'gate_photo_required: the evidence must be a photo or device reading of the offloaded goods';
  end if;
  if e.submitted_by <> p_actor then
    raise exception 'gate_photo_required: the person at the gate must be the one who took the photo';
  end if;
  if e.state = 'REJECTED' then raise exception 'gate_photo_required: that photo was rejected, take another'; end if;
  if e.captured_at is null then raise exception 'gate_photo_required: the photo must carry the time it was taken'; end if;
  if length(btrim(e.storage_ref)) < 3 then raise exception 'gate_photo_required: the photo file is missing'; end if;
  update deliveries
     set state = 'ARRIVED',
         gate_recorded_by = p_actor,
         gate_at = now(),
         gate_vehicle = btrim(p_vehicle),
         gate_photo_evidence = p_photo
   where id = p_delivery;
  perform core.log(
    p_tenant, p_actor, 'delivery.arrived', 'delivery', p_delivery::text,
    jsonb_build_object('vehicle', btrim(p_vehicle), 'photo', p_photo, 'photo_at', e.captured_at),
    p_correlation, array[p_photo]
  );
end $$;

revoke all on function core.record_gate_entry(uuid, uuid, uuid, text, uuid, text) from public;
grant execute on function core.record_gate_entry(uuid, uuid, uuid, text, uuid, text) to oasward_app;

reset role;
