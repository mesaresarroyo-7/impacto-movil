-- Impacto Móvil: esquema de aplicación. Ejecutar con rol postgres en Supabase.
-- Las funciones RPC son invoker; las comprobaciones de tablas protegen también REST directo.
begin;
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  created_at timestamptz not null default now()
);
insert into public.teams(id,name) values ('11111111-1111-4111-8111-111111111111','Impacto Móvil · Equipo comercial') on conflict(id) do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) between 2 and 120),
  email text not null,
  role text not null default 'asesor' check(role in ('asesor','control','supervisor')),
  team_id uuid not null default '11111111-1111-4111-8111-111111111111' references public.teams(id),
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists profiles_team_role_idx on public.profiles(team_id,role,active);

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) default '11111111-1111-4111-8111-111111111111',
  name text not null check(length(btrim(name)) between 2 and 120),
  service_type text not null check(service_type in ('movil','fijo')),
  monthly_price numeric(10,2) not null check(monthly_price > 0 and monthly_price <= 10000),
  technology text,
  includes_tv boolean not null default false,
  active boolean not null default true,
  version integer not null default 1 check(version > 0),
  created_at timestamptz not null default now(),
  constraint plan_technology check ((service_type = 'movil' and technology is null and not includes_tv) or (service_type = 'fijo' and technology = 'Fibra óptica'))
);
create unique index if not exists plans_team_name_idx on public.plans(team_id,lower(name));

create sequence if not exists public.sale_reference_seq;
create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  team_id uuid not null references public.teams(id),
  advisor_id uuid not null references public.profiles(id),
  assigned_control_id uuid references public.profiles(id),
  client_name text not null check(length(btrim(client_name)) between 3 and 160),
  document_type text not null check(document_type in ('DNI','CE')),
  document_number text not null,
  phone text not null check(phone ~ '^9[0-9]{8}$'),
  address text,
  district text,
  service_type text not null check(service_type in ('movil','fijo')),
  operation_type text not null check(operation_type in ('linea_nueva','portabilidad','instalacion')),
  plan_id uuid not null references public.plans(id),
  plan_name text not null,
  monthly_price numeric(10,2) not null check(monthly_price > 0),
  plan_version integer not null,
  plan_includes_tv boolean not null default false,
  technology text,
  decoders integer not null default 0 check(decoders between 0 and 3),
  repeaters integer not null default 0 check(repeaters between 0 and 2),
  status text not null default 'pendiente' check(status in ('pendiente','observada','validada')),
  observation text,
  version integer not null default 1 check(version > 0),
  request_id uuid not null,
  duplicate_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  capture_started_at timestamptz,
  unique(advisor_id,request_id),
  constraint sale_document check((document_type = 'DNI' and document_number ~ '^[0-9]{8}$') or (document_type = 'CE' and document_number ~ '^[A-Za-z0-9]{9,12}$')),
  constraint sale_operation check((service_type='movil' and operation_type in ('linea_nueva','portabilidad') and decoders=0 and repeaters=0 and technology is null) or (service_type='fijo' and operation_type='instalacion' and technology='Fibra óptica' and length(btrim(address)) >= 5 and length(btrim(district)) >= 2)),
  constraint sale_observation check(status <> 'observada' or length(btrim(observation)) between 5 and 1000)
);
create index if not exists sales_team_created_idx on public.sales(team_id,created_at desc);
create index if not exists sales_advisor_created_idx on public.sales(advisor_id,created_at desc);
create index if not exists sales_queue_idx on public.sales(team_id,status,assigned_control_id);
create index if not exists sales_document_idx on public.sales(team_id,document_number,service_type);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id),
  sale_id uuid references public.sales(id),
  actor_id uuid references public.profiles(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_team_created_idx on public.audit_logs(team_id,created_at desc);
create index if not exists audit_sale_created_idx on public.audit_logs(sale_id,created_at desc);

-- Sólo devuelven datos de autorización de la identidad autenticada; evitan recursión RLS.
create or replace function private.my_team() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.team_id from public.profiles p where auth.uid() is not null and p.id=auth.uid() and p.active;
$$;
create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where auth.uid() is not null and p.id=auth.uid() and p.active;
$$;
revoke all on function private.my_team() from public,anon;
revoke all on function private.my_role() from public,anon;
grant execute on function private.my_team(), private.my_role() to authenticated;

alter table public.teams enable row level security;
alter table public.profiles enable row level security;
alter table public.plans enable row level security;
alter table public.sales enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select to authenticated using(id=private.my_team());
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using(id=(select auth.uid()) or team_id=private.my_team());
drop policy if exists profiles_supervise on public.profiles;
create policy profiles_supervise on public.profiles for update to authenticated using(team_id=private.my_team() and private.my_role()='supervisor') with check(team_id=private.my_team() and private.my_role()='supervisor');
drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to authenticated using(team_id=private.my_team());
drop policy if exists plans_create on public.plans;
create policy plans_create on public.plans for insert to authenticated with check(team_id=private.my_team() and private.my_role()='supervisor');
drop policy if exists plans_update on public.plans;
create policy plans_update on public.plans for update to authenticated using(team_id=private.my_team() and private.my_role()='supervisor') with check(team_id=private.my_team() and private.my_role()='supervisor');
drop policy if exists sales_read on public.sales;
create policy sales_read on public.sales for select to authenticated using(team_id=private.my_team() and (advisor_id=(select auth.uid()) or private.my_role() in ('control','supervisor')));
drop policy if exists sales_create on public.sales;
create policy sales_create on public.sales for insert to authenticated with check(team_id=private.my_team() and advisor_id=(select auth.uid()) and private.my_role() in ('asesor','supervisor'));
drop policy if exists sales_update on public.sales;
create policy sales_update on public.sales for update to authenticated using(team_id=private.my_team() and (advisor_id=(select auth.uid()) or private.my_role() in ('control','supervisor'))) with check(team_id=private.my_team() and (advisor_id=(select auth.uid()) or private.my_role() in ('control','supervisor')));
drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated using(team_id=private.my_team() and (private.my_role()='supervisor' or (sale_id is not null and exists(select 1 from public.sales s where s.id=sale_id))));

revoke all on public.teams,public.profiles,public.plans,public.sales,public.audit_logs from anon;
revoke all on public.teams,public.profiles,public.plans,public.sales,public.audit_logs from authenticated;
grant select on public.teams,public.profiles,public.plans,public.sales,public.audit_logs to authenticated;
grant update on public.profiles to authenticated;
grant insert,update on public.plans,public.sales to authenticated;
grant usage on sequence public.sale_reference_seq to authenticated;

-- Auth sólo conserva el nombre editable; rol y activación siempre nacen seguros.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_schema <> 'auth' or tg_table_name <> 'users' then raise exception 'Contexto de trigger inválido' using errcode='42501'; end if;
  insert into public.profiles(id,full_name,email,role,team_id,active)
  values(new.id,left(coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'),''),'Nuevo asesor'),120),coalesce(new.email,''),'asesor','11111111-1111-4111-8111-111111111111',false)
  on conflict(id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public,anon,authenticated;
drop trigger if exists on_impacto_auth_user_created on auth.users;
create trigger on_impacto_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

create or replace function private.guard_profile() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare actor public.profiles;
begin
  if auth.uid() is null then
    if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
    raise exception 'Se requiere sesión' using errcode='42501';
  end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null or actor.role <> 'supervisor' or old.team_id <> actor.team_id then raise exception 'Sólo el supervisor administra usuarios' using errcode='42501'; end if;
  if new.id<>old.id or new.team_id<>old.team_id or new.email<>old.email or new.created_at<>old.created_at then raise exception 'No se pueden alterar identidad, correo o equipo' using errcode='42501'; end if;
  new.full_name:=btrim(new.full_name);
  -- Bloqueo del equipo serializa cambios de supervisores y conserva al menos uno activo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.team_id::text,0));
  if old.role='supervisor' and old.active and (new.role<>'supervisor' or not new.active) and not exists(select 1 from public.profiles p where p.team_id=old.team_id and p.id<>old.id and p.role='supervisor' and p.active) then
    raise exception 'El equipo debe conservar un supervisor activo';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_profile() from public,anon,authenticated;
drop trigger if exists guard_profile on public.profiles;
create trigger guard_profile before update on public.profiles for each row execute function private.guard_profile();

create or replace function private.guard_plan() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then
    if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
    raise exception 'Se requiere sesión' using errcode='42501';
  end if;
  if private.my_role()<>'supervisor' or private.my_role() is null then raise exception 'Sólo el supervisor administra planes' using errcode='42501'; end if;
  if tg_op='INSERT' then new.team_id:=private.my_team(); new.version:=1; new.created_at:=now();
  else
    if new.id<>old.id or new.team_id<>old.team_id or new.created_at<>old.created_at then raise exception 'Identidad del plan inmutable' using errcode='42501'; end if;
    if new.service_type<>old.service_type then raise exception 'El tipo de servicio de un plan no puede cambiar. Crea un nuevo plan y desactiva el anterior.'; end if;
    new.version:=old.version+1;
  end if;
  new.name:=btrim(new.name);
  new.technology:=case when new.service_type='fijo' then 'Fibra óptica' else null end;
  if new.service_type='movil' then new.includes_tv:=false; end if;
  return new;
end;
$$;
revoke all on function private.guard_plan() from public,anon,authenticated;
drop trigger if exists guard_plan on public.plans;
create trigger guard_plan before insert or update on public.plans for each row execute function private.guard_plan();

-- Confirma coincidencias del equipo sin exponer ventas de otros asesores.
create or replace function private.has_sale_duplicate(p_document text,p_plan uuid,p_address text,p_date date,p_exclude uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare actor_team uuid; fixed_plan boolean;
begin
  if auth.uid() is null then raise exception 'Se requiere sesión' using errcode='42501'; end if;
  select p.team_id into actor_team from public.profiles p where p.id=auth.uid() and p.active;
  if actor_team is null then raise exception 'Cuenta inactiva' using errcode='42501'; end if;
  select p.service_type='fijo' into fixed_plan from public.plans p where p.id=p_plan and p.team_id=actor_team;
  if not found then return false; end if;
  return exists(select 1 from public.sales s where s.team_id=actor_team and s.document_number=p_document and s.plan_id=p_plan and s.id<>p_exclude and timezone('America/Lima',s.created_at)::date=p_date and (not fixed_plan or lower(regexp_replace(btrim(coalesce(s.address,'')),'\s+',' ','g'))=lower(regexp_replace(btrim(coalesce(p_address,'')),'\s+',' ','g'))));
end;
$$;
revoke all on function private.has_sale_duplicate(text,uuid,text,date,uuid) from public,anon;
grant execute on function private.has_sale_duplicate(text,uuid,text,date,uuid) to authenticated;
create or replace function private.guard_sale() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare actor public.profiles; chosen public.plans; is_capture boolean;
begin
  if auth.uid() is null then
    if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
    raise exception 'Se requiere sesión' using errcode='42501';
  end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null then raise exception 'Cuenta inactiva' using errcode='42501'; end if;
  if tg_op='INSERT' then
    if actor.role not in ('asesor','supervisor') then raise exception 'Sólo un asesor registra ventas' using errcode='42501'; end if;
    new.team_id:=actor.team_id; new.advisor_id:=actor.id;
    new.reference:='IM-'||to_char(now(),'YYYY')||'-'||lpad(nextval('public.sale_reference_seq')::text,6,'0');
    new.status:='pendiente'; new.version:=1; new.created_at:=now(); new.updated_at:=now(); new.reviewed_by:=null; new.reviewed_at:=null; new.observation:=null;
    is_capture:=true;
  else
    if old.team_id<>actor.team_id then raise exception 'Venta de otro equipo' using errcode='42501'; end if;
    if new.id<>old.id or new.reference<>old.reference or new.team_id<>old.team_id or new.advisor_id<>old.advisor_id or new.request_id<>old.request_id or new.created_at<>old.created_at or new.capture_started_at is distinct from old.capture_started_at then
      raise exception 'Identidad de venta inmutable' using errcode='42501';
    end if;
    if new.version<>old.version+1 then raise exception 'Otra persona modificó esta venta. Actualiza antes de guardar.' using errcode='PT409'; end if;
    if old.status='validada' then raise exception 'Una venta validada no se puede modificar'; end if;
    is_capture:=actor.role='asesor' or (actor.role='supervisor' and old.advisor_id=actor.id and new.status='pendiente');
    if is_capture then
      if new.status<>'pendiente' then raise exception 'El asesor sólo puede reenviar la venta como pendiente' using errcode='42501'; end if;
      if row(new.plan_name,new.monthly_price,new.plan_version,new.technology,new.plan_includes_tv) is distinct from row(old.plan_name,old.monthly_price,old.plan_version,old.technology,old.plan_includes_tv) then raise exception 'El precio y el detalle del plan se obtienen del catálogo' using errcode='42501'; end if;
      if old.advisor_id<>actor.id then raise exception 'Sólo puedes corregir tus propias ventas' using errcode='42501'; end if;
      if new.assigned_control_id is distinct from old.assigned_control_id then raise exception 'La asignación sólo la administra control o supervisión' using errcode='42501'; end if;
      new.status:='pendiente'; new.observation:=old.observation; new.reviewed_by:=null; new.reviewed_at:=null;
    else
      if actor.role not in ('control','supervisor') then raise exception 'Sin permiso de revisión' using errcode='42501'; end if;
      if actor.role='control' and old.assigned_control_id is not null and old.assigned_control_id<>actor.id then raise exception 'Esta venta está asignada a otro control' using errcode='42501'; end if;
      if (to_jsonb(new) - array['status','observation','reviewed_by','reviewed_at','assigned_control_id','updated_at','version']) is distinct from (to_jsonb(old) - array['status','observation','reviewed_by','reviewed_at','assigned_control_id','updated_at','version']) then
        raise exception 'Control revisa la venta; los datos comerciales los corrige el asesor' using errcode='42501';
      end if;
      if new.status not in ('observada','validada') then raise exception 'Estado de revisión inválido'; end if;
      if new.status='observada' and (new.observation is null or length(btrim(new.observation)) not between 5 and 1000) then raise exception 'Describe la observación entre 5 y 1000 caracteres'; end if;
      if new.status='validada' then new.observation:=null; else new.observation:=btrim(new.observation); end if;
      if actor.role='control' then new.assigned_control_id:=actor.id; end if;
      new.reviewed_by:=actor.id; new.reviewed_at:=now();
    end if;
    new.updated_at:=now();
  end if;
  if new.assigned_control_id is not null and (tg_op='INSERT' or new.assigned_control_id is distinct from old.assigned_control_id) and not exists(select 1 from public.profiles p where p.id=new.assigned_control_id and p.team_id=actor.team_id and p.role='control' and p.active) then raise exception 'Selecciona un control activo de tu equipo'; end if;
  if not is_capture then return new; end if;
  new.client_name:=btrim(new.client_name); new.document_number:=upper(btrim(new.document_number)); new.phone:=btrim(new.phone);
  new.address:=nullif(btrim(new.address),''); new.district:=nullif(btrim(new.district),'');
  if length(new.client_name) not between 3 and 160 then raise exception 'Ingresa el nombre completo del cliente'; end if;
  if new.document_type not in ('DNI','CE') or (new.document_type='DNI' and new.document_number !~ '^[0-9]{8}$') or (new.document_type='CE' and new.document_number !~ '^[A-Z0-9]{9,12}$') then raise exception 'Documento inválido: DNI de 8 dígitos o CE de 9 a 12 caracteres'; end if;
  if new.phone !~ '^9[0-9]{8}$' then raise exception 'El celular debe tener 9 dígitos y comenzar en 9'; end if;
  select * into chosen from public.plans where id=new.plan_id and team_id=actor.team_id;
  if chosen.id is null or chosen.service_type<>new.service_type then raise exception 'El plan no corresponde al servicio seleccionado'; end if;
  if tg_op='INSERT' or new.plan_id<>old.plan_id then
    if not chosen.active then raise exception 'El plan seleccionado está deshabilitado'; end if;
    new.plan_name:=chosen.name; new.monthly_price:=chosen.monthly_price; new.plan_version:=chosen.version; new.technology:=chosen.technology; new.plan_includes_tv:=chosen.includes_tv;
  else
    new.plan_name:=old.plan_name; new.monthly_price:=old.monthly_price; new.plan_version:=old.plan_version; new.technology:=old.technology; new.plan_includes_tv:=old.plan_includes_tv;
  end if;
  if new.service_type='movil' then
    if new.operation_type not in ('linea_nueva','portabilidad') then raise exception 'Móvil requiere línea nueva o portabilidad'; end if;
    if new.decoders<>0 or new.repeaters<>0 then raise exception 'Móvil no admite decodificadores ni repetidores'; end if;
    new.technology:=null;
  elsif new.service_type='fijo' then
    if new.operation_type<>'instalacion' then raise exception 'Fijo requiere instalación'; end if;
    if new.address is null or length(new.address)<5 or new.district is null or length(new.district)<2 then raise exception 'Completa dirección y distrito de instalación'; end if;
    if new.plan_includes_tv and new.decoders not between 1 and 3 then raise exception 'Los planes con TV requieren entre 1 y 3 decodificadores'; end if;
    if not new.plan_includes_tv and new.decoders<>0 then raise exception 'El plan sin TV debe tener 0 decodificadores'; end if;
    if new.repeaters not between 0 and 2 then raise exception 'Selecciona de 0 a 2 repetidores'; end if;
    new.technology:='Fibra óptica';
  else raise exception 'Servicio inválido'; end if;
  if new.capture_started_at>now()+interval '5 minutes' then raise exception 'La hora de inicio no puede estar en el futuro'; end if;
  if tg_op='INSERT' or new.document_number<>old.document_number or new.plan_id<>old.plan_id or new.address is distinct from old.address then
    -- Anexo 3: documento + plan + fecha de Lima; fijo añade dirección.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.team_id::text||':'||new.document_number||':'||new.plan_id::text||':'||timezone('America/Lima',new.created_at)::date::text,0));
    if not new.duplicate_confirmed and private.has_sale_duplicate(new.document_number,new.plan_id,new.address,timezone('America/Lima',new.created_at)::date,new.id) then
      raise exception 'Ya existe una venta de este documento, plan y fecha (misma dirección en fijo). Confirma el duplicado para continuar.' using errcode='23505';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_sale() from public,anon,authenticated;
drop trigger if exists guard_sale on public.sales;
create trigger guard_sale before insert or update on public.sales for each row execute function private.guard_sale();

-- Captura auditoría en la misma transacción; ningún cliente puede insertarla o cambiarla.
create or replace function private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); event_team uuid; event_sale uuid; event_action text; event_details jsonb;
begin
  -- El bootstrap postgres no representa una acción de un usuario de la aplicación.
  if actor is null then return new; end if;
  if not exists(select 1 from public.profiles p where p.id=actor and p.active) then raise exception 'Actor de auditoría inválido' using errcode='42501'; end if;
  event_team:=new.team_id;
  if tg_table_name='sales' then
    event_sale:=new.id;
    event_action:=case when tg_op='INSERT' then 'venta_creada' when new.status='validada' then 'venta_validada' when new.status='observada' then 'venta_observada' else 'venta_corregida' end;
    event_details:=jsonb_build_object('reference',new.reference,'version',new.version,'status',new.status,'observation',new.observation,'after',to_jsonb(new));
    if tg_op='UPDATE' then event_details:=event_details||jsonb_build_object('before',to_jsonb(old)); end if;
  elsif tg_table_name='plans' then
    event_action:=case when tg_op='INSERT' then 'plan_creado' else 'plan_actualizado' end;
    event_details:=jsonb_build_object('plan_id',new.id,'name',new.name,'after',to_jsonb(new));
    if tg_op='UPDATE' then event_details:=event_details||jsonb_build_object('before',to_jsonb(old)); end if;
  elsif tg_table_name='profiles' then
    event_action:='usuario_actualizado'; event_details:=jsonb_build_object('user_id',new.id,'full_name',new.full_name,'before',to_jsonb(old),'after',to_jsonb(new));
  else raise exception 'Tabla de auditoría inválida' using errcode='42501'; end if;
  insert into public.audit_logs(team_id,sale_id,actor_id,action,details) values(event_team,event_sale,actor,event_action,event_details);
  return new;
end;
$$;
revoke all on function private.audit_change() from public,anon,authenticated;
drop trigger if exists audit_sale on public.sales;
create trigger audit_sale after insert or update on public.sales for each row execute function private.audit_change();
drop trigger if exists audit_plan on public.plans;
create trigger audit_plan after insert or update on public.plans for each row execute function private.audit_change();
drop trigger if exists audit_profile on public.profiles;
create trigger audit_profile after update on public.profiles for each row execute function private.audit_change();


create or replace function public.save_sale(p_payload jsonb,p_sale_id uuid default null,p_expected_version integer default null,p_request_id uuid default null) returns public.sales
language plpgsql security invoker set search_path = '' as $$
declare actor public.profiles; saved public.sales; existing public.sales;
begin
  if auth.uid() is null then raise exception 'Se requiere sesión' using errcode='42501'; end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null or actor.role not in ('asesor','supervisor') then raise exception 'No tienes permiso para registrar ventas' using errcode='42501'; end if;
  if jsonb_typeof(p_payload)<>'object' or p_payload is null then raise exception 'Datos de venta inválidos'; end if;
  if p_sale_id is null then
    if p_request_id is null then raise exception 'Se requiere un identificador de solicitud'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_request_id::text,0));
    select * into saved from public.sales where advisor_id=actor.id and request_id=p_request_id;
    if found then return saved; end if;
    insert into public.sales(reference,team_id,advisor_id,assigned_control_id,client_name,document_type,document_number,phone,address,district,service_type,operation_type,plan_id,plan_name,monthly_price,plan_version,decoders,repeaters,request_id,duplicate_confirmed,capture_started_at)
    values('',actor.team_id,actor.id,nullif(p_payload->>'assigned_control_id','')::uuid,p_payload->>'client_name',p_payload->>'document_type',p_payload->>'document_number',p_payload->>'phone',nullif(p_payload->>'address',''),nullif(p_payload->>'district',''),p_payload->>'service_type',p_payload->>'operation_type',(p_payload->>'plan_id')::uuid,'',1,1,coalesce((p_payload->>'decoders')::integer,0),coalesce((p_payload->>'repeaters')::integer,0),p_request_id,coalesce((p_payload->>'duplicate_confirmed')::boolean,false),nullif(p_payload->>'capture_started_at','')::timestamptz)
    returning * into saved;
  else
    select * into existing from public.sales where id=p_sale_id for update;
    if not found or existing.advisor_id<>actor.id then raise exception 'No puedes corregir esta venta' using errcode='42501'; end if;
    if p_expected_version is null or existing.version<>p_expected_version then raise exception 'Otra persona modificó esta venta. Actualiza antes de guardar.' using errcode='PT409'; end if;
    update public.sales set client_name=p_payload->>'client_name',document_type=p_payload->>'document_type',document_number=p_payload->>'document_number',phone=p_payload->>'phone',address=nullif(p_payload->>'address',''),district=nullif(p_payload->>'district',''),service_type=p_payload->>'service_type',operation_type=p_payload->>'operation_type',plan_id=(p_payload->>'plan_id')::uuid,decoders=coalesce((p_payload->>'decoders')::integer,0),repeaters=coalesce((p_payload->>'repeaters')::integer,0),duplicate_confirmed=coalesce((p_payload->>'duplicate_confirmed')::boolean,false),status='pendiente',version=p_expected_version+1
    where id=p_sale_id and version=p_expected_version returning * into saved;
    if not found then raise exception 'La venta cambió durante el guardado' using errcode='PT409'; end if;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_sale(jsonb,uuid,integer,uuid) from public,anon;
grant execute on function public.save_sale(jsonb,uuid,integer,uuid) to authenticated;

create or replace function public.review_sale(p_sale_id uuid,p_status text,p_observation text,p_expected_version integer) returns public.sales
language plpgsql security invoker set search_path = '' as $$
declare actor public.profiles; existing public.sales; saved public.sales;
begin
  if auth.uid() is null then raise exception 'Se requiere sesión' using errcode='42501'; end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null or actor.role not in ('control','supervisor') then raise exception 'No tienes permiso para revisar ventas' using errcode='42501'; end if;
  if p_status not in ('observada','validada') or p_status is null then raise exception 'Estado de revisión inválido'; end if;
  select * into existing from public.sales where id=p_sale_id for update;
  if not found then raise exception 'La venta no está disponible' using errcode='42501'; end if;
  if p_expected_version is null or existing.version<>p_expected_version then raise exception 'Otra persona modificó esta venta. Actualiza antes de revisar.' using errcode='PT409'; end if;
  update public.sales set status=p_status,observation=nullif(btrim(p_observation),''),version=p_expected_version+1 where id=p_sale_id and version=p_expected_version returning * into saved;
  if not found then raise exception 'La venta cambió durante la revisión' using errcode='PT409'; end if;
  return saved;
end;
$$;
revoke all on function public.review_sale(uuid,text,text,integer) from public,anon;
grant execute on function public.review_sale(uuid,text,text,integer) to authenticated;

insert into public.plans(id,team_id,name,service_type,monthly_price,technology,includes_tv) values
('22222222-2222-4222-8222-222222222221','11111111-1111-4111-8111-111111111111','Max 29.90','movil',29.90,null,false),
('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Max 49.90','movil',49.90,null,false),
('22222222-2222-4222-8222-222222222223','11111111-1111-4111-8111-111111111111','Max Ilimitado 69.90','movil',69.90,null,false),
('22222222-2222-4222-8222-222222222224','11111111-1111-4111-8111-111111111111','Fibra 200 Mbps','fijo',69,'Fibra óptica',false),
('22222222-2222-4222-8222-222222222225','11111111-1111-4111-8111-111111111111','Fibra 300 Mbps','fijo',79,'Fibra óptica',false),
('22222222-2222-4222-8222-222222222226','11111111-1111-4111-8111-111111111111','Fibra 300 Mbps + TV Estándar Pro','fijo',160,'Fibra óptica',true)
on conflict(id) do nothing;

-- Realtime respeta las políticas SELECT de cada conexión autenticada.
do $$
declare table_name text;
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach table_name in array array['sales','plans','profiles'] loop
      if not exists(select 1 from pg_publication_tables p where p.pubname='supabase_realtime' and p.schemaname='public' and p.tablename=table_name) then
        execute format('alter publication supabase_realtime add table public.%I',table_name);
      end if;
    end loop;
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;






