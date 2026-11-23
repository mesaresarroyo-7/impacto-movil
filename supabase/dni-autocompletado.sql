-- Aplicar después de nombres-es.sql. Las ventas históricas conservan sus datos.
begin;
set local lock_timeout = '5s';

create table if not exists public.clientes (
  team_id uuid not null references public.equipos(id),
  advisor_id uuid not null references public.usuarios(id),
  dni text not null check (dni ~ '^[0-9]{8}$'),
  nombre_completo text not null check (pg_catalog.length(pg_catalog.btrim(nombre_completo)) between 3 and 160),
  telefono text not null check (telefono ~ '^9[0-9]{8}$'),
  actualizado_en timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (team_id, advisor_id, dni)
);

create index if not exists clientes_busqueda_equipo_idx
  on public.clientes (team_id, dni, actualizado_en desc, advisor_id);

create table if not exists public.dni_demo (
  dni text primary key check (dni ~ '^999900(0[1-9]|1[0-9]|20)$'),
  nombres text not null,
  apellido_paterno text not null,
  apellido_materno text not null,
  telefono text check (telefono ~ '^9[0-9]{8}$')
);

alter table public.clientes enable row level security;
alter table public.dni_demo enable row level security;
revoke all on public.clientes, public.dni_demo from public, anon, authenticated;

insert into public.dni_demo (dni, nombres, apellido_paterno, apellido_materno, telefono) values
  ('99990001','LUCIA FERNANDA','QUISPE','MAMANI','900000001'),
  ('99990002','CARLOS ALBERTO','HUAMAN','TORRES','900000002'),
  ('99990003','ROSA ELENA','FLORES','CHAVEZ','900000003'),
  ('99990004','JUAN PABLO','MENDOZA','RIOS','900000004'),
  ('99990005','MARIA DEL PILAR','CASTILLO','VEGA','900000005'),
  ('99990006','LUIS MIGUEL','RAMOS','SALAZAR',null),
  ('99990007','ANA SOFIA','GUTIERREZ','PAREDES',null),
  ('99990008','JOSE ANTONIO','VARGAS','HUERTA',null),
  ('99990009','CARMEN ROSA','ROJAS','DELGADO',null),
  ('99990010','DIEGO ARMANDO','SANCHEZ','CCORI',null),
  ('99990011','PATRICIA','MORALES','ESPINOZA',null),
  ('99990012','RICARDO','CRUZ','VILLANUEVA',null),
  ('99990013','KAREN JULISSA','PALOMINO','LEON',null),
  ('99990014','MIGUEL ANGEL','APAZA','CONDORI',null),
  ('99990015','GABRIELA','NUÑEZ','CARDENAS',null),
  ('99990016','EDWIN','TICONA','HUAYTA',null),
  ('99990017','SANDRA MILAGROS','REYES','CAMPOS',null),
  ('99990018','FRANK','CHOQUE','LAURA',null),
  ('99990019','VANESSA','MEDINA','ORTIZ',null),
  ('99990020','OSCAR RAUL','ZAPATA','INGA',null)
on conflict (dni) do nothing;

alter table public.ventas
  add column if not exists cliente_dni text,
  add column if not exists origen_datos_cliente text;

do $constraints$
begin
  if not exists (
    select from pg_catalog.pg_constraint
    where conrelid = 'public.ventas'::pg_catalog.regclass
      and conname = 'ventas_cliente_documento_valido'
  ) then
    alter table public.ventas add constraint ventas_cliente_documento_valido
      check (cliente_dni is null or (document_type = 'DNI' and cliente_dni = document_number));
  end if;
  if not exists (
    select from pg_catalog.pg_constraint
    where conrelid = 'public.ventas'::pg_catalog.regclass
      and conname = 'ventas_origen_datos_cliente_valido'
  ) then
    alter table public.ventas add constraint ventas_origen_datos_cliente_valido
      check (origen_datos_cliente in ('cache','reniec_demo','reniec','manual'));
  end if;
  if not exists (
    select from pg_catalog.pg_constraint
    where conrelid = 'public.ventas'::pg_catalog.regclass
      and conname = 'ventas_cliente_fkey'
  ) then
    -- La referencia se comprueba después de guardar el cliente en la misma transacción.
    alter table public.ventas add constraint ventas_cliente_fkey
      foreign key (team_id, advisor_id, cliente_dni) references public.clientes(team_id, advisor_id, dni)
      deferrable initially deferred;
  end if;
end;
$constraints$;

create index if not exists ventas_cliente_fkey_idx
  on public.ventas (team_id, advisor_id, cliente_dni) where cliente_dni is not null;

-- Mantener la proyección del alias con su seguridad por fila tras agregar columnas.
create or replace view public.sales with (security_invoker = true) as select * from public.ventas;

create or replace function private.buscar_cliente_dni(p_dni text, p_incluir_demo boolean)
returns jsonb
language plpgsql stable security definer set search_path = '' as $rpc$
declare
  usuario uuid := auth.uid();
  equipo uuid := private.my_team();
  rol text := private.my_role();
  nombre text;
  celular text;
  origen text;
begin
  if usuario is null or equipo is null or rol is null or rol not in ('asesor','supervisor') then
    raise exception 'Tu usuario no puede consultar clientes.' using errcode = '42501';
  end if;
  if p_dni is null or p_dni !~ '^[0-9]{8}$' then
    raise exception 'El DNI debe tener ocho dígitos.' using errcode = '22023';
  end if;
  if p_incluir_demo is not true and exists (select from public.dni_demo d where d.dni = p_dni) then
    return pg_catalog.jsonb_build_object('encontrado', false);
  end if;

  -- Refleja el alcance de ventas: el asesor ve sus clientes y el supervisor los del equipo.
  select c.nombre_completo, c.telefono into nombre, celular
  from public.clientes c
  where c.team_id = equipo and c.dni = p_dni
    and (c.advisor_id = usuario or rol = 'supervisor')
    and exists (
      select from public.ventas v
      where v.team_id = c.team_id and v.advisor_id = c.advisor_id and v.cliente_dni = c.dni
    )
  order by c.actualizado_en desc, c.advisor_id
  limit 1;

  if not found then
    -- Aprovechar una venta anterior al cambio sin escribir ni migrar datos históricos.
    select v.client_name, v.phone into nombre, celular
    from public.ventas v
    where v.team_id = equipo and v.cliente_dni is null
      and v.document_type = 'DNI' and v.document_number = p_dni
      and (v.advisor_id = usuario or rol = 'supervisor')
    order by v.created_at desc, v.id
    limit 1;
  end if;

  if found then
    origen := 'cache';
  elsif p_incluir_demo is true then
    select pg_catalog.concat_ws(' ', d.nombres, d.apellido_paterno, d.apellido_materno), d.telefono
      into nombre, celular
    from public.dni_demo d
    where d.dni = p_dni;
    if found then
      origen := case when celular is null then 'reniec_demo' else 'cache' end;
    end if;
  end if;

  if origen is null then
    return pg_catalog.jsonb_build_object('encontrado', false);
  end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'encontrado', true, 'origen', origen, 'nombre_completo', nombre, 'telefono', celular
  ));
end;
$rpc$;

revoke all on function private.buscar_cliente_dni(text,boolean) from public, anon, authenticated;
grant execute on function private.buscar_cliente_dni(text,boolean) to authenticated;

create or replace function public.consultar_cliente_dni(p_dni text, p_incluir_demo boolean default true)
returns jsonb
language sql stable security invoker set search_path = '' as $public_rpc$
  select private.buscar_cliente_dni(p_dni, p_incluir_demo);
$public_rpc$;

revoke all on function public.consultar_cliente_dni(text,boolean) from public, anon, authenticated;
grant execute on function public.consultar_cliente_dni(text,boolean) to authenticated;

create or replace function private.set_sale_client_metadata()
returns trigger
language plpgsql security invoker set search_path = '' as $metadata$
declare
  origen_valido text;
begin
  if auth.uid() is null then return new; end if;

  if tg_op = 'UPDATE' then
    if new.origen_datos_cliente is distinct from old.origen_datos_cliente then
      raise exception 'El origen del primer guardado es inmutable.' using errcode = '42501';
    end if;
    if row(new.document_type, new.document_number, new.client_name, new.phone)
       is not distinct from row(old.document_type, old.document_number, old.client_name, old.phone) then
      new.cliente_dni := old.cliente_dni;
      return new;
    end if;
  elsif new.document_type = 'DNI' and new.origen_datos_cliente in ('cache','reniec_demo') then
    origen_valido := public.consultar_cliente_dni(new.document_number)->>'origen';
    if new.origen_datos_cliente is distinct from origen_valido then
      new.origen_datos_cliente := 'manual';
    end if;
  else
    new.origen_datos_cliente := 'manual';
  end if;

  new.cliente_dni := case when new.document_type = 'DNI' then new.document_number end;
  return new;
end;
$metadata$;

revoke all on function private.set_sale_client_metadata() from public, anon, authenticated;

-- El nombre del disparador lo sitúa después de guard_sale, que valida y normaliza.
create or replace trigger set_sale_client_metadata
  before insert or update of document_type, document_number, client_name, phone, cliente_dni, origen_datos_cliente
  on public.ventas for each row execute function private.set_sale_client_metadata();

create or replace function private.cache_sale_client()
returns trigger
language plpgsql security definer set search_path = '' as $cache$
begin
  if auth.uid() is distinct from new.advisor_id or new.cliente_dni is null then return new; end if;
  if tg_op = 'UPDATE' and row(new.cliente_dni, new.client_name, new.phone)
    is not distinct from row(old.cliente_dni, old.client_name, old.phone) then
    return new;
  end if;

  insert into public.clientes as c (team_id, advisor_id, dni, nombre_completo, telefono)
  values (new.team_id, new.advisor_id, new.cliente_dni, new.client_name, new.phone)
  on conflict (team_id, advisor_id, dni) do update
    set nombre_completo = excluded.nombre_completo,
        telefono = excluded.telefono,
        actualizado_en = excluded.actualizado_en
    where c.actualizado_en <= excluded.actualizado_en;
  return new;
end;
$cache$;

revoke all on function private.cache_sale_client() from public, anon, authenticated;

-- AFTER evita grabar la caché si se descarta un INSERT o falla la venta.
create or replace trigger cache_sale_client
  after insert or update of document_type, document_number, client_name, phone, cliente_dni
  on public.ventas for each row execute function private.cache_sale_client();


-- La RPC de ventas conserva firma, reintento, control de versión y mediciones.
create or replace function public.save_sale(
  p_payload jsonb, p_sale_id uuid default null, p_expected_version integer default null,
  p_request_id uuid default null
) returns public.ventas
language plpgsql security invoker set search_path = '' as $$
declare
  actor public.usuarios;
  saved public.ventas;
  existing public.ventas;
  conflicting_constraint text;
begin
  if auth.uid() is null then raise exception 'Se requiere sesión' using errcode='42501'; end if;
  select * into actor from public.usuarios where id=auth.uid() and active;
  if actor.id is null or actor.role not in ('asesor','supervisor') then
    raise exception 'No tienes permiso para registrar ventas' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload)<>'object' or p_payload is null then
    raise exception 'Datos de venta inválidos';
  end if;

  if p_sale_id is null then
    if p_request_id is null then raise exception 'Se requiere un identificador de solicitud'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_request_id::text,0));
    select * into saved from public.ventas where advisor_id=actor.id and request_id=p_request_id;
    if found then return saved; end if;

    -- Identificar el caso repetido antes de comprobar los duplicados comerciales.
    if p_payload->>'measurement_run' is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        jsonb_build_array('measurement', actor.id, p_payload->>'measurement_run',
                          p_payload->>'measurement_phase', p_payload->>'measurement_case')::text, 0
      ));
      if exists (
        select from public.ventas where advisor_id=actor.id
          and measurement_run=p_payload->>'measurement_run'
          and measurement_phase=p_payload->>'measurement_phase'
          and measurement_case=p_payload->>'measurement_case'
      ) then
        raise exception 'Ya registraste este caso para la fase y jornada seleccionadas.' using errcode='PT422';
      end if;
    end if;

    begin
      insert into public.ventas (
        reference, team_id, advisor_id, assigned_control_id, client_name, document_type,
        document_number, phone, address, district, service_type, operation_type, plan_id,
        plan_name, monthly_price, plan_version, decoders, repeaters, request_id,
        duplicate_confirmed, capture_started_at, app_version, capture_duration_seconds,
        measurement_run, measurement_phase, measurement_case, origen_datos_cliente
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
        p_payload->>'measurement_run', p_payload->>'measurement_phase', p_payload->>'measurement_case',
        p_payload->>'origen_datos_cliente'
      ) returning * into saved;
    exception when unique_violation then
      get stacked diagnostics conflicting_constraint = constraint_name;
      if conflicting_constraint = 'sales_measurement_case_idx' then
        raise exception 'Ya registraste este caso para la fase y jornada seleccionadas.' using errcode='PT422';
      end if;
      raise;
    end;
  else
    select * into existing from public.ventas where id=p_sale_id for update;
    if not found or existing.advisor_id<>actor.id then
      raise exception 'No puedes corregir esta venta' using errcode='42501';
    end if;
    if p_expected_version is null or existing.version<>p_expected_version then
      raise exception 'Otra persona modificó esta venta. Actualiza antes de guardar.' using errcode='PT409';
    end if;
    update public.ventas set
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
