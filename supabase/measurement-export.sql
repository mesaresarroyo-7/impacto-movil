-- Ejecutar después del cambio que añade los campos de medición a public.sales.
begin;

create or replace function public.export_measurement_run(p_phase text, p_run text)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  result jsonb;
begin
  if private.my_role() is distinct from 'supervisor' then
    raise exception 'Solo supervisión puede exportar el Anexo 4' using errcode = '42501';
  end if;
  if p_phase is null or p_phase not in ('preprueba','posprueba') or nullif(btrim(p_run),'') is null then
    raise exception 'Selecciona una fase y una jornada' using errcode = '22023';
  end if;

  -- Una sola lectura coherente de la jornada y su bitácora. El valor escalar
  -- evita que la paginación HTTP trunque el conjunto o los eventos de una venta.
  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.advisor_id, row_data.case_code), '[]'::jsonb)
  into result
  from (
    select s.id as sale_id, s.reference, s.request_id, s.measurement_phase as phase,
      s.measurement_run as run_code, s.measurement_case as case_code,
      s.advisor_id, advisor.full_name as advisor_name, advisor.role as advisor_role,
      s.assigned_control_id as control_id, s.app_version,
      s.capture_started_at as opened_at, s.created_at as saved_at,
      (s.created_at at time zone 'America/Lima')::date as local_date,
      round(extract(epoch from s.created_at - s.capture_started_at) / 60, 2) as minutes,
      s.capture_duration_seconds as duration_seconds,
      -- En una corrección pueden cambiar el plan o el servicio; la ficha
      -- conserva la configuración que el asesor registró al medir la captura.
      coalesce(creation.original ->> 'service_type', s.service_type) as service,
      coalesce(creation.original ->> 'operation_type', s.operation_type) as operation,
      coalesce(creation.original ->> 'plan_name', s.plan_name) as plan,
      coalesce((creation.original ->> 'plan_version')::integer, s.plan_version) as plan_version,
      coalesce((creation.original ->> 'decoders')::integer, s.decoders) as decoders,
      coalesce((creation.original ->> 'repeaters')::integer, s.repeaters) as repeaters,
      creation.id as creation_event_id,
      (creation.actor_id is not null and creation.actor_id = s.advisor_id) as identified_author,
      (select count(*) from public.audit_logs e where e.sale_id = s.id
         and e.action = 'venta_corregida' and e.actor_id = s.advisor_id) as corrections,
      review.id as review_event_id, review.actor_id as reviewer_id, review.created_at as review_at
    from public.sales s
    join public.profiles advisor on advisor.id = s.advisor_id
    left join lateral (
      select e.id, e.actor_id, e.details -> 'after' as original
      from public.audit_logs e where e.sale_id = s.id and e.action = 'venta_creada'
      order by e.created_at, e.id limit 1
    ) creation on true
    left join lateral (
      select e.id, e.actor_id, e.created_at from public.audit_logs e
      where e.sale_id = s.id and e.action in ('venta_observada','venta_validada')
        and e.actor_id is not null
      order by e.created_at desc, e.id desc limit 1
    ) review on true
    where s.team_id = private.my_team() and s.measurement_phase = p_phase and s.measurement_run = p_run
  ) as row_data;
  return result;
end;
$$;

revoke all on function public.export_measurement_run(text,text) from public, anon;
grant execute on function public.export_measurement_run(text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
