-- Anexo 4. En una instalación nueva aplicar schema.sql, fixes.sql,
-- review-hardening.sql y este archivo, en ese orden. Sobre 1.1.0 basta este archivo.
-- Se conserva NULL en registros anteriores y en clientes sin instrumentación.
begin;

alter table public.sales
  add column if not exists app_version text,
  add column if not exists capture_duration_seconds numeric(14,3),
  add column if not exists measurement_run text,
  add column if not exists measurement_phase text,
  add column if not exists measurement_case text;

do $$
begin
  if not exists (
    select from pg_constraint
    where conrelid = 'public.sales'::regclass and conname = 'sales_capture_metadata_valid'
  ) then
    alter table public.sales add constraint sales_capture_metadata_valid check (
      (app_version is null or (
        app_version = btrim(app_version) and length(app_version) between 1 and 128
      ))
      and (capture_duration_seconds is null or (
        capture_duration_seconds >= 0 and capture_duration_seconds <> 'NaN'::numeric
      ))
      and (
        (measurement_run is null and measurement_phase is null and measurement_case is null)
        or (
          measurement_run is not null and measurement_run = btrim(measurement_run)
          and length(measurement_run) between 1 and 80
          and measurement_phase is not null and measurement_phase in ('preprueba','posprueba')
          and measurement_case is not null and measurement_case ~ '^V0[1-8]$'
          and capture_started_at is not null and capture_duration_seconds is not null
          and app_version is not null
        )
      )
    );
  end if;
end;
$$;

create unique index if not exists sales_measurement_case_idx
  on public.sales (measurement_run, measurement_phase, advisor_id, measurement_case)
  where measurement_run is not null;

-- Un reenvío o una revisión nunca debe cambiar la medición de la captura original.
create or replace function private.keep_sale_measurement() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if row(new.app_version, new.capture_duration_seconds, new.measurement_run,
         new.measurement_phase, new.measurement_case)
     is distinct from
     row(old.app_version, old.capture_duration_seconds, old.measurement_run,
         old.measurement_phase, old.measurement_case) then
    raise exception 'La medición del primer guardado es inmutable.' using errcode='42501';
  end if;
  return new;
end;
$$;

create or replace trigger keep_sale_measurement before update of
  app_version, capture_duration_seconds, measurement_run, measurement_phase, measurement_case
  on public.sales for each row execute function private.keep_sale_measurement();

revoke all on function private.keep_sale_measurement() from public, anon, authenticated;

-- Conserva la firma, los permisos y el control optimista de save_sale de la versión 1.1.
create or replace function public.save_sale(
  p_payload jsonb, p_sale_id uuid default null, p_expected_version integer default null,
  p_request_id uuid default null
) returns public.sales
language plpgsql security invoker set search_path = '' as $$
declare
  actor public.profiles;
  saved public.sales;
  existing public.sales;
  conflicting_constraint text;
begin
  if auth.uid() is null then raise exception 'Se requiere sesión' using errcode='42501'; end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null or actor.role not in ('asesor','supervisor') then
    raise exception 'No tienes permiso para registrar ventas' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload)<>'object' or p_payload is null then
    raise exception 'Datos de venta inválidos';
  end if;

  if p_sale_id is null then
    if p_request_id is null then raise exception 'Se requiere un identificador de solicitud'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_request_id::text,0));
    select * into saved from public.sales where advisor_id=actor.id and request_id=p_request_id;
    if found then return saved; end if;

    -- Identificar el caso repetido antes de comprobar los duplicados comerciales.
    if p_payload->>'measurement_run' is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        jsonb_build_array('measurement', actor.id, p_payload->>'measurement_run',
                          p_payload->>'measurement_phase', p_payload->>'measurement_case')::text, 0
      ));
      if exists (
        select from public.sales where advisor_id=actor.id
          and measurement_run=p_payload->>'measurement_run'
          and measurement_phase=p_payload->>'measurement_phase'
          and measurement_case=p_payload->>'measurement_case'
      ) then
        raise exception 'Ya registraste este caso para la fase y jornada seleccionadas.' using errcode='PT422';
      end if;
    end if;

    begin
      insert into public.sales (
        reference, team_id, advisor_id, assigned_control_id, client_name, document_type,
        document_number, phone, address, district, service_type, operation_type, plan_id,
        plan_name, monthly_price, plan_version, decoders, repeaters, request_id,
        duplicate_confirmed, capture_started_at, app_version, capture_duration_seconds,
        measurement_run, measurement_phase, measurement_case
      ) values (
        '', actor.team_id, actor.id, nullif(p_payload->>'assigned_control_id','')::uuid,
        p_payload->>'client_name', p_payload->>'document_type', p_payload->>'document_number',
        p_payload->>'phone', nullif(p_payload->>'address',''), nullif(p_payload->>'district',''),
        p_payload->>'service_type', p_payload->>'operation_type', (p_payload->>'plan_id')::uuid,
        '', 1, 1, coalesce((p_payload->>'decoders')::integer,0),
        coalesce((p_payload->>'repeaters')::integer,0), p_request_id,
        coalesce((p_payload->>'duplicate_confirmed')::boolean,false),
        nullif(p_payload->>'capture_started_at','')::timestamptz,
        p_payload->>'app_version', (p_payload->>'capture_duration_seconds')::numeric,
        p_payload->>'measurement_run', p_payload->>'measurement_phase', p_payload->>'measurement_case'
      ) returning * into saved;
    exception when unique_violation then
      get stacked diagnostics conflicting_constraint = constraint_name;
      if conflicting_constraint = 'sales_measurement_case_idx' then
        raise exception 'Ya registraste este caso para la fase y jornada seleccionadas.' using errcode='PT422';
      end if;
      raise;
    end;
  else
    select * into existing from public.sales where id=p_sale_id for update;
    if not found or existing.advisor_id<>actor.id then
      raise exception 'No puedes corregir esta venta' using errcode='42501';
    end if;
    if p_expected_version is null or existing.version<>p_expected_version then
      raise exception 'Otra persona modificó esta venta. Actualiza antes de guardar.' using errcode='PT409';
    end if;
    update public.sales set
      client_name=p_payload->>'client_name', document_type=p_payload->>'document_type',
      document_number=p_payload->>'document_number', phone=p_payload->>'phone',
      address=nullif(p_payload->>'address',''), district=nullif(p_payload->>'district',''),
      service_type=p_payload->>'service_type', operation_type=p_payload->>'operation_type',
      plan_id=(p_payload->>'plan_id')::uuid, decoders=coalesce((p_payload->>'decoders')::integer,0),
      repeaters=coalesce((p_payload->>'repeaters')::integer,0),
      duplicate_confirmed=coalesce((p_payload->>'duplicate_confirmed')::boolean,false),
      status='pendiente', version=p_expected_version+1
    where id=p_sale_id and version=p_expected_version returning * into saved;
    if not found then raise exception 'La venta cambió durante el guardado' using errcode='PT409'; end if;
  end if;
  return saved;
end;
$$;

revoke all on function public.save_sale(jsonb,uuid,integer,uuid) from public, anon;
grant execute on function public.save_sale(jsonb,uuid,integer,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
