-- Revisión técnica: concurrencia administrativa y paginación estable.
-- Aplicar después de schema.sql y fixes.sql. No contiene datos ni credenciales.
begin;

alter table public.profiles add column if not exists version integer not null default 1;
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_version_positive') then
    alter table public.profiles add constraint profiles_version_positive check(version > 0);
  end if;
end $$;

create or replace function private.guard_profile() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare actor public.profiles;
begin
  if auth.uid() is null then
    if current_user in ('postgres','supabase_admin','service_role') then
      new.version:=old.version+1;
      return new;
    end if;
    raise exception 'Se requiere sesión' using errcode='42501';
  end if;
  select * into actor from public.profiles where id=auth.uid() and active;
  if actor.id is null or actor.role <> 'supervisor' or old.team_id <> actor.team_id then raise exception 'Sólo el supervisor administra usuarios' using errcode='42501'; end if;
  if new.id<>old.id or new.team_id<>old.team_id or new.email<>old.email or new.created_at<>old.created_at then raise exception 'No se pueden alterar identidad, correo o equipo' using errcode='42501'; end if;
  if new.version is distinct from old.version+1 then
    raise exception 'El acceso cambió. Carga la versión actual antes de guardar.' using errcode='PT409';
  end if;
  new.full_name:=btrim(new.full_name);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.team_id::text,0));
  if old.role='supervisor' and old.active and (new.role<>'supervisor' or not new.active) and not exists(select 1 from public.profiles p where p.team_id=old.team_id and p.id<>old.id and p.role='supervisor' and p.active) then
    raise exception 'El equipo debe conservar un supervisor activo';
  end if;
  return new;
end;
$$;

create or replace function private.guard_plan() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then
    if current_user in ('postgres','supabase_admin','service_role') then
      if tg_op='UPDATE' then new.version:=old.version+1; else new.version:=1; end if;
      return new;
    end if;
    raise exception 'Se requiere sesión' using errcode='42501';
  end if;
  if private.my_role()<>'supervisor' or private.my_role() is null then raise exception 'Sólo el supervisor administra planes' using errcode='42501'; end if;
  if tg_op='INSERT' then new.team_id:=private.my_team(); new.version:=1; new.created_at:=now();
  else
    if new.id<>old.id or new.team_id<>old.team_id or new.created_at<>old.created_at then raise exception 'Identidad del plan inmutable' using errcode='42501'; end if;
    if new.service_type<>old.service_type then raise exception 'El tipo de servicio de un plan no puede cambiar. Crea un nuevo plan y desactiva el anterior.'; end if;
    if new.version is distinct from old.version+1 then
      raise exception 'El plan cambió. Carga la versión actual antes de guardar.' using errcode='PT409';
    end if;
  end if;
  new.name:=btrim(new.name);
  new.technology:=case when new.service_type='fijo' then 'Fibra óptica' else null end;
  if new.service_type='movil' then new.includes_tv:=false; end if;
  return new;
end;
$$;

revoke all on function private.guard_profile(), private.guard_plan() from public,anon,authenticated;

-- El segundo criterio desambigua filas con la misma fecha, sin offsets desplazables.
create index if not exists sales_team_cursor_idx on public.sales(team_id,created_at desc,id desc);
create index if not exists sales_advisor_cursor_idx on public.sales(advisor_id,created_at desc,id desc);
create index if not exists audit_team_cursor_idx on public.audit_logs(team_id,created_at desc,id desc);
create index if not exists audit_sale_cursor_idx on public.audit_logs(sale_id,created_at desc,id desc);
notify pgrst, 'reload schema';
commit;
