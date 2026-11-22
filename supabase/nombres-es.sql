-- Paso 2: aplicar después de nombres-es-preparacion.sql y del cliente de transición.
-- Por defecto deja las tablas en español. Para revertir, ejecutar en la MISMA
-- conexión 'set impacto_movil.nombres_destino = ''en''' antes de este archivo.
-- La reversión intercambia los nombres y conserva cualquier venta posterior.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
select pg_advisory_xact_lock(hashtextextended('impacto-movil:nombres-publicos', 0));

do $intercambiar$
declare
  destino text := coalesce(nullif(current_setting('impacto_movil.nombres_destino',true),''),'es');
  ingles text[] := array['teams','profiles','plans','sales','audit_logs'];
  espanol text[] := array['equipos','usuarios','planes','ventas','historial'];
  anteriores text[];
  nuevos text[];
  i integer;
  tabla_oid oid;
  vista_oid oid;
  tabla_nombre name;
  vista_nombre name;
  funcion regprocedure;
  ddl text;
  original text;
  cambio text;
  temporal name := 'impacto_movil_alias_en_transicion';
begin
  if destino not in ('es','en') then raise exception 'Destino de nombres no válido: %', destino; end if;
  anteriores := case when destino='es' then ingles else espanol end;
  nuevos := case when destino='es' then espanol else ingles end;
  if to_regclass(format('public.%I',temporal)) is not null then
    raise exception 'El nombre transitorio public.% ya está ocupado', temporal;
  end if;

  for i in 1..array_length(ingles,1) loop
    select c.oid, c.relname into strict tabla_oid, tabla_nombre
    from pg_class c where c.oid in (to_regclass(format('public.%I',ingles[i])), to_regclass(format('public.%I',espanol[i])))
    and c.relkind='r' and c.relrowsecurity;
    select c.oid, c.relname into strict vista_oid, vista_nombre
    from pg_class c where c.oid in (to_regclass(format('public.%I',ingles[i])), to_regclass(format('public.%I',espanol[i])))
    and c.relkind='v' and c.reloptions @> array['security_invoker=true']
    and c.relowner=(select t.relowner from pg_class t where t.oid=tabla_oid);
    execute format('lock table public.%I in access exclusive mode', tabla_nombre);
    execute format('create temporary view nombres_impacto_modelo as select * from public.%I', tabla_nombre);
    if pg_get_viewdef(vista_oid) is distinct from pg_get_viewdef('pg_temp.nombres_impacto_modelo'::regclass) then
      raise exception 'El alias public.% no coincide exactamente con public.%', vista_nombre, tabla_nombre;
    end if;
    drop view pg_temp.nombres_impacto_modelo;

    -- Cada fila y columna, política RLS, ACL, clave foránea, índice, trigger
    -- y entrada de la publicación permanece en el mismo objeto físico.
    if tabla_nombre <> nuevos[i] then
      execute format('alter view public.%I rename to %I', vista_nombre, temporal);
      execute format('alter table public.%I rename to %I', tabla_nombre, nuevos[i]);
      execute format('alter view public.%I rename to %I', temporal, anteriores[i]);
    end if;
    if to_regclass(format('public.%I',nuevos[i])) <> tabla_oid
       or to_regclass(format('public.%I',anteriores[i])) <> vista_oid then
      raise exception 'No se conservaron las identidades de public.% y su alias', nuevos[i];
    end if;
  end loop;

  -- El cuerpo en texto de las rutinas SQL/PLpgSQL (incluidas declaraciones de
  -- tipos de fila) no se reescribe con ALTER TABLE. CREATE OR REPLACE mantiene
  -- el OID, los permisos y las dependencias del trigger y del RPC. Conservar el
  -- search_path, SECURITY INVOKER/DEFINER y la versión aplicada a este proyecto.
  foreach funcion in array array[
    'private.my_team()'::regprocedure, 'private.my_role()'::regprocedure,
    'private.handle_new_user()'::regprocedure, 'private.guard_profile()'::regprocedure,
    'private.guard_plan()'::regprocedure, 'private.guard_sale()'::regprocedure,
    'private.has_sale_duplicate(text,uuid,text,date,uuid)'::regprocedure,
    'private.audit_change()'::regprocedure, 'private.keep_sale_measurement()'::regprocedure,
    'public.save_sale(jsonb,uuid,integer,uuid)'::regprocedure,
    'public.review_sale(uuid,text,text,integer)'::regprocedure,
    'public.export_measurement_run(text,text)'::regprocedure
  ] loop
    original := pg_get_functiondef(funcion);
    ddl := original;
    for i in 1..array_length(anteriores,1) loop
      -- Coincidencia de identificadores completos: no traducir nombres de
      -- índices, constraints, claves de JSON, secuencias o eventos de negocio.
      ddl := regexp_replace(ddl, '\mpublic\.' || anteriores[i] || '\M', 'public.' || nuevos[i], 'g');
      if funcion = 'private.audit_change()'::regprocedure then
        cambio := '(\mtg_table_name[[:space:]]*=[[:space:]]*)' || quote_literal(anteriores[i]);
        ddl := regexp_replace(ddl, cambio, '\1' || quote_literal(nuevos[i]), 'gi');
      end if;
    end loop;
    if ddl <> original then execute ddl; end if;
  end loop;

  -- El vínculo identidad/perfil sigue apuntando a auth.users(id), nunca a una vista.
  if not exists (
    select from pg_constraint k
    join pg_attribute perfil_id on perfil_id.attrelid=k.conrelid and perfil_id.attname='id'
    join pg_attribute cuenta_id on cuenta_id.attrelid=k.confrelid and cuenta_id.attname='id'
    where k.contype='f' and k.conrelid=to_regclass(format('public.%I',nuevos[2])) and k.confrelid='auth.users'::regclass
      and k.conkey=array[perfil_id.attnum] and k.confkey=array[cuenta_id.attnum]
  ) then raise exception 'No se encontró la clave de perfil a auth.users(id)'; end if;
  if exists (
    select from pg_proc p join pg_class v on v.oid=to_regclass(format('public.%I',nuevos[4]))
    where p.oid in ('public.save_sale(jsonb,uuid,integer,uuid)'::regprocedure,
                    'public.review_sale(uuid,text,text,integer)'::regprocedure)
      and (p.prorettype <> v.reltype or p.prosecdef)
  ) then raise exception 'Los RPC de ventas requieren el tipo físico de la venta y SECURITY INVOKER'; end if;

  -- Un PostgreSQL de laboratorio puede no incluir Realtime. Si la publicación
  -- de Supabase está presente, los tres canales productivos son obligatorios.
  if exists (select from pg_publication where pubname='supabase_realtime')
     and exists (
       select from unnest(array[nuevos[2],nuevos[3],nuevos[4]]) nombre
       where not exists (select from pg_publication_tables p where p.pubname='supabase_realtime'
                         and p.schemaname='public' and p.tablename=nombre)
     ) then raise exception 'Faltan relaciones físicas en supabase_realtime'; end if;
end;
$intercambiar$;

-- No dejar una selección previa de reversión activa para la próxima ejecución.
select set_config('impacto_movil.nombres_destino', '', false);
notify pgrst, 'reload schema';
commit;
