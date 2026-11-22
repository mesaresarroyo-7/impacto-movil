-- Paso 1, después de measurement-export.sql. Las tablas y Realtime conservan sus nombres.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
select pg_advisory_xact_lock(hashtextextended('impacto-movil:nombres-publicos', 0));

-- Permisos explícitos efectivos de una relación o de una columna. El propietario se
-- conserva aparte. Un permiso otorgado por más de una vía se agrupa por beneficiario.
create or replace function pg_temp.acl_impacto(p_oid oid)
returns table (columna name, beneficiario oid, permiso text, delegable boolean)
language sql stable set search_path = pg_catalog as $acl$
  with entradas as (
    select null::name as columna, c.relowner, x.*
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
    where c.oid = p_oid
    union all
    select a.attname, c.relowner, x.*
    from pg_class c join pg_attribute a on a.attrelid = c.oid
    cross join lateral aclexplode(a.attacl) x
    where c.oid = p_oid and a.attnum > 0 and not a.attisdropped
  )
  select columna, grantee, privilege_type, bool_or(is_grantable)
  from entradas where grantee <> relowner group by columna, grantee, privilege_type;
$acl$;

do $preparar$
declare
  par record;
  base record;
  alias_oid oid;
  ingles_oid oid;
  espanol_oid oid;
  alias_nombre name;
  es_nueva boolean;
  entrada record;
  receptor text;
  privilegio text;
begin
  for par in select * from (values
    ('teams','equipos'), ('profiles','usuarios'), ('plans','planes'),
    ('sales','ventas'), ('audit_logs','historial')
  ) m(ingles,espanol) loop
    ingles_oid := to_regclass(format('public.%I', par.ingles));
    espanol_oid := to_regclass(format('public.%I', par.espanol));
    select c.oid, c.relname, c.relowner, c.relrowsecurity into strict base
    from pg_class c where c.oid in (ingles_oid, espanol_oid) and c.relkind = 'r';
    if not base.relrowsecurity then raise exception 'Falta RLS en public.%', base.relname; end if;
    alias_nombre := case when base.relname = par.ingles then par.espanol else par.ingles end;
    alias_oid := to_regclass(format('public.%I', alias_nombre));
    es_nueva := alias_oid is null;

    if es_nueva then
      execute format('create view public.%I with (security_invoker=true) as select * from public.%I', alias_nombre, base.relname);
      execute format('alter view public.%I owner to %I', alias_nombre, pg_get_userbyid(base.relowner));
      alias_oid := to_regclass(format('public.%I', alias_nombre));
    end if;

    -- Comparar con la definición que PostgreSQL genera hoy para la proyección
    -- completa. Una vista homónima de otro origen, filtrada o con columnas
    -- distintas no es un alias válido.
    execute format('create temporary view nombres_impacto_modelo as select * from public.%I', base.relname);
    if not exists (
      select from pg_class c where c.oid = alias_oid and c.relkind = 'v'
      and c.relowner = base.relowner and c.reloptions @> array['security_invoker=true']
    ) or pg_get_viewdef(alias_oid) is distinct from pg_get_viewdef('pg_temp.nombres_impacto_modelo'::regclass) then
      raise exception 'El objeto public.% no es el alias esperado de public.%', alias_nombre, base.relname;
    end if;
    drop view pg_temp.nombres_impacto_modelo;

    if es_nueva then
      -- Supabase puede aplicar privilegios predeterminados al crear la vista.
      -- Retirarlos antes de conceder los permisos observados en la tabla.
      for entrada in select distinct columna, beneficiario from pg_temp.acl_impacto(alias_oid) loop
        receptor := case when entrada.beneficiario = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(entrada.beneficiario)) end;
        privilegio := case when entrada.columna is null then 'ALL PRIVILEGES' else format('ALL PRIVILEGES (%I)', entrada.columna) end;
        execute format('revoke %s on public.%I from %s', privilegio, alias_nombre, receptor);
      end loop;
      for entrada in select * from pg_temp.acl_impacto(base.oid) loop
        receptor := case when entrada.beneficiario = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(entrada.beneficiario)) end;
        privilegio := entrada.permiso || case when entrada.columna is null then '' else format(' (%I)', entrada.columna) end;
        execute format('grant %s on public.%I to %s %s', privilegio, alias_nombre, receptor,
                       case when entrada.delegable then 'with grant option' else '' end);
      end loop;
    end if;

    if exists (select * from pg_temp.acl_impacto(base.oid) except select * from pg_temp.acl_impacto(alias_oid))
       or exists (select * from pg_temp.acl_impacto(alias_oid) except select * from pg_temp.acl_impacto(base.oid)) then
      raise exception 'Los permisos por tabla o columna de public.% y public.% difieren', base.relname, alias_nombre;
    end if;
  end loop;
end;
$preparar$;

drop function pg_temp.acl_impacto(oid);
notify pgrst, 'reload schema';
commit;
