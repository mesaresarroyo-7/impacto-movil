-- ÚNICAMENTE PARA UNA INSTANCIA POSTGRESQL LOCAL Y AISLADA DE RESTAURACIÓN.
-- No ejecutar contra el proyecto Supabase publicado.
-- Crea nombres de roles necesarios para restaurar ACL/policies; NO crea cuentas
-- con contraseña, accesos LOGIN, membresías ni privilegios administrativos globales.
-- postgres debe ser el rol del laboratorio que ejecuta pg_restore --no-owner.
begin;
do $$
declare required_role text;
begin
  if current_database() !~ '^impacto_restore(_[a-zA-Z0-9_]+)?$' then
    raise exception 'Este script sólo admite bases de laboratorio impacto_restore o impacto_restore_*';
  end if;
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet) then
    raise exception 'Este script sólo admite una conexión a PostgreSQL local';
  end if;
  foreach required_role in array array[
    'anon', 'authenticated', 'service_role', 'authenticator',
    'supabase_auth_admin', 'supabase_admin', 'supabase_storage_admin',
    'supabase_functions_admin', 'supabase_realtime_admin',
    'dashboard_user', 'supabase_read_only_user'
  ] loop
    if not exists(select 1 from pg_roles where rolname=required_role) then
      execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls',required_role);
    end if;
  end loop;
end;
$$;
commit;
