-- Ajustes idempotentes posteriores a schema.sql. Ejecutar como postgres.
-- PT409 expresa conflicto de versión HTTP409 sin la semántica de retry SQL40001.
begin;
alter table public.sales drop constraint if exists sale_document;
alter table public.sales add constraint sale_document check((document_type = 'DNI' and document_number ~ '^[0-9]{8}$') or (document_type = 'CE' and document_number ~ '^[A-Za-z0-9]{9,12}$'));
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

revoke all on function private.guard_plan(), private.guard_sale() from public,anon,authenticated;
revoke all on function public.save_sale(jsonb,uuid,integer,uuid), public.review_sale(uuid,text,text,integer) from public,anon;
grant execute on function public.save_sale(jsonb,uuid,integer,uuid), public.review_sale(uuid,text,text,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
