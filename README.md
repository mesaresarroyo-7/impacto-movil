# Impacto Móvil 1.3.1

Sistema web para registrar, revisar y dar seguimiento a las ventas de Impacto Móvil. La interfaz usa React, TypeScript y Vite; Supabase proporciona autenticación y persistencia, con permisos por usuario, rol y equipo. El sistema requiere conexión a Internet.

**Aplicación publicada:** https://impacto-movil.vercel.app

**Repositorio privado:** https://github.com/mesaresarroyo-7/impacto-movil

Los registros y las cuentas utilizados en la entrega son ficticios. Las credenciales de demostración están en el archivo local `CREDENCIALES.txt`, excluido de Git y del despliegue. Las cuentas de supervisión, control y asesoría permiten comprobar el acceso de cada rol.

## Medición de ventas para el Anexo 4

Cada venta nueva guarda el identificador de la compilación publicada y los segundos transcurridos en el navegador desde la apertura del formulario hasta el envío que se guarda. Supabase registra por separado la hora del primer guardado. Las correcciones conservan ambos valores originales. Las ventas históricas mantienen los datos que se recogieron en su momento.

Para una medición, los cuatro asesores usan el mismo código de jornada y la misma fase. En cada alta activan la opción del Anexo 4 y seleccionan su caso V01–V08. Para las tres ventas de comprobación del cronómetro (CP14), usen una jornada aparte. El supervisor puede consultar y descargar cada jornada desde **Reportes**. La ficha incluye campos para anotar las incidencias observadas. La jornada completa contiene 32 ventas, 16 móviles y 16 fijas.

## Autocompletar al registrar una venta

Escriba los ocho dígitos del DNI. El formulario consulta primero los clientes accesibles para su cuenta. Los datos de una venta guardada con éxito se pueden recuperar en un registro posterior. El nombre y el teléfono se pueden corregir en el formulario y la dirección se escribe manualmente. Si el DNI queda incompleto, no aparece o la consulta falla, continúe con la captura manual.

La demostración usa 20 fichas ficticias. Pruebe `99990001` para ver nombre y teléfono, o `99990010` para ver únicamente el nombre antes de guardar la primera venta. La siguiente consulta del segundo DNI podrá recuperar el teléfono guardado por el asesor. `12345678` permite demostrar la captura manual cuando no existe una ficha previa para ese documento.

La Edge Function `consulta-dni` requiere una sesión activa. El entorno de demostración usa el modo predeterminado `demo`. Antes de habilitar el modo `real` hay que elegir un proveedor autorizado, configurar sus secretos `RENIEC_URL` y `RENIEC_TOKEN`, verificar el mapeo de su respuesta y validar en el servidor el origen del dato que se guarda con la venta. El proveedor solo completa el nombre. El teléfono se obtiene de una venta guardada en el sistema.

El origen se conserva con la venta y se puede consultar en el SQL Editor.

```sql
select origen_datos_cliente, count(*) as ventas
from public.ventas
where origen_datos_cliente is not null
group by origen_datos_cliente
order by origen_datos_cliente;
```

## Cambios de la versión 1.1.0

- El cambio de identidad, incluso desde otra pestaña, reinicia el espacio privado y descarta respuestas de la sesión anterior.
- El detalle abierto recibe las actualizaciones del listado. Un conflicto ofrece **Actualizar detalle**; los formularios en edición conservan su borrador.
- Catálogo y usuarios comprueban la versión antes de guardar para evitar sobrescrituras entre supervisores.
- Las consultas extensas usan paginación por cursor para evitar repeticiones causadas por nuevas inserciones entre páginas.
- Los indicadores se recuperan después de un error temporal de auditoría.
- Se añadieron pruebas de regresión, concurrencia con ocho identidades y una alternativa de respaldo local cifrado.

## Uso en línea y en Windows

La dirección publicada funciona sin iniciar un servidor en el equipo. Inicie sesión con una cuenta habilitada.

Para abrir el proyecto desde GitHub en Windows, use **Code → Download ZIP** y extraiga la carpeta, o clone la rama `main`. Necesita Internet, Node.js 24.15 o posterior de la rama 24 y una cuenta habilitada.

1. Ejecute **INICIAR.cmd** en la carpeta del proyecto. El primer inicio instala las dependencias fijadas en el repositorio.
2. Espere a que se abra **http://127.0.0.1:5173**.
3. Inicie sesión con una cuenta habilitada en Impacto Móvil. El archivo `.env` del repositorio ya contiene la conexión publicable al Supabase de Impacto Móvil.
4. Al terminar, ejecute **DETENER.cmd**. Cerrar el navegador no detiene el servidor.

`INICIAR.cmd` inicia Vite en segundo plano y reutiliza una instancia propia. Si otro programa ocupa el puerto 5173, informa el conflicto. `DETENER.cmd` verifica la carpeta, fecha de creación y línea de comandos del proceso antes de detenerlo. Los registros locales están en `.local/server.log` y `.local/server-error.log`.

## Preparar una instalación con otro proyecto Supabase

Instale Node.js 24.15 o una versión posterior de la rama 24. Clone el repositorio privado con una cuenta que tenga acceso e instale las dependencias del archivo de bloqueo.

```sh
git clone https://github.com/mesaresarroyo-7/impacto-movil.git
cd impacto-movil
npm ci
```

Copie `.env.example` como `.env.local` y configure `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con la URL y la clave publicable del mismo proyecto Supabase. Use un proyecto propio para una instalación de prueba.

En un proyecto Supabase nuevo, ejecute los archivos SQL en este orden:

1. `supabase/schema.sql`
2. `supabase/fixes.sql`
3. `supabase/review-hardening.sql`
4. `supabase/measurement.sql`
5. `supabase/measurement-export.sql`
6. `supabase/nombres-es-preparacion.sql`
7. `supabase/nombres-es.sql`
8. `supabase/dni-autocompletado.sql`

Despliegue `supabase/functions/consulta-dni` en el mismo proyecto Supabase y mantenga habilitada la verificación JWT. La función usa las claves publicables del entorno de Supabase.

El esquema crea un equipo y seis planes de ejemplo. En Supabase, habilite el acceso por correo y contraseña, compruebe que la Data API exponga el esquema `public` y configure las URL de retorno de Auth para la aplicación local y, si corresponde, el dominio publicado. [Guía de URL de retorno de Supabase](https://supabase.com/docs/guides/auth/redirect-urls)

### Habilitar la primera cuenta de supervisor

1. Después de ejecutar los siete archivos SQL, cree y confirme una cuenta de correo y contraseña en **Authentication → Users** del proyecto nuevo. El disparador de Auth crea su perfil comercial inactivo en `public.usuarios`.
2. Copie el UUID de esa cuenta. En **SQL Editor**, con el rol administrativo `postgres`, sustituya el UUID de ejemplo y ejecute esta consulta. Debe devolver una fila con el rol `supervisor` y `active = true`.

   ```sql
   update public.usuarios as usuario
   set role = 'supervisor', active = true
   where usuario.id = '00000000-0000-0000-0000-000000000000'::uuid
     and not exists (
       select 1 from public.usuarios as supervisor
       where supervisor.team_id = usuario.team_id
         and supervisor.role = 'supervisor'
         and supervisor.active
     )
   returning usuario.id, usuario.role, usuario.active;
   ```

3. Inicie la aplicación y entre con esa cuenta. Cree las demás cuentas en Auth y actívelas desde **Equipo y accesos** con el rol de asesor, control o supervisor. Desde **Catálogo de planes** puede ajustar los seis planes de ejemplo.

### Iniciar la aplicación

Las tablas principales de la operación son `public.equipos`, `public.usuarios`, `public.planes`, `public.ventas` y `public.historial`. Cada cuenta de Supabase Auth tiene su perfil comercial en `public.usuarios`. El autocompletado utiliza las tablas protegidas `public.clientes` y `public.dni_demo`.

```powershell
npm run dev
npm run check
npm run build
```

`dev` inicia Vite en `127.0.0.1:5173`. `check` comprueba TypeScript y `build` genera `dist/`. `vercel.json` define el build, la salida y las reglas de la aplicación publicada.

### Actualizar desde la versión 1.2.0

Aplique el paso 6 de la lista de archivos SQL, publique la interfaz 1.2.1 y después aplique el paso 7. La interfaz consulta los nombres en español desde el paso 6 y reconoce los eventos de las tablas físicas en ambos idiomas. Tras el paso 7, las vistas con los nombres anteriores mantienen el acceso por REST. Recargue las pestañas de la versión anterior para recibir los cambios en tiempo real.

## Pruebas técnicas

Verificación de la versión 1.1.0: **16 de noviembre de 2026, America/Lima**. TypeScript y build aprobados; 10 pruebas de componentes, 7 pruebas unitarias de administración/paginación, 17 comprobaciones de integración, 10 de reglas comerciales y 9 de la revisión adicional aprobadas.

La prueba de concurrencia utilizó ocho identidades distintas —cuatro asesores y cuatro controles— y 40 operaciones: 20 guardados y 20 consultas. Las 40 finalizaron en menos de tres segundos; p95 observado 240.08 ms y máximo 249.06 ms. Se aprobaron sus tres criterios. Es una medición acotada del entorno de demostración.

```powershell
npm test
npm run test:integration
npm run test:extra
npm run test:revision
npm run test:concurrencia
```

`npm test` ejecuta pruebas unitarias y de interfaz con servicios simulados. Los otros comandos se conectan a Supabase y crean registros de prueba. Ejecútelos en un proyecto de demostración. Para reproducirlos en un proyecto nuevo, cree y habilite estos usuarios con una contraseña de prueba común elegida para ese entorno. Todos usan el dominio `impactomovil.test`.

| Rol | Parte antes de `@` |
| --- | --- |
| Supervisor | `supervisor` |
| Asesor | `asesor`, `asesor2`, `asesor3`, `asesor4` |
| Control | `control`, `control2`, `control3`, `control4` |

Guarde la contraseña elegida en el archivo local `CREDENCIALES.txt`, con el siguiente formato. El archivo está excluido de Git.

```text
Contrasena de las cuatro cuentas: tu_contrasena_de_prueba
```

`VERIFICACION.md` detalla los resultados y sus límites. La evidencia de las comprobaciones de nube se conserva en `.local/verificacion-*.json`, excluida del repositorio.

## Respaldos y recuperación

Se configuró la tarea de Windows **ImpactoMovilRespaldoDiario**, a las **23:00**, con retención de siete días. Un disparo real de la tarea terminó correctamente (`LastTaskResult=0`). Requiere este equipo encendido, la sesión del usuario de Windows disponible y conexión a Internet. El secreto de conexión y los archivos de respaldo están protegidos con Windows DPAPI para ese usuario.

El respaldo incluye los esquemas `public`, `private` y `auth`, sus datos y permisos GRANT/REVOKE. No incluye archivos de Storage ni la configuración completa de Supabase o Vercel. La pérdida del perfil DPAPI o del equipo puede impedir recuperar las copias locales. El alcance, ejecución manual y procedimiento de restauración están en `scripts/respaldo-README.txt`.

Se realizó una restauración aislada en PostgreSQL local con los permisos conservados. Coincidieron los conteos y huellas de las cinco tablas: 1 equipo, 53 ventas, 9 perfiles, 7 planes y 98 eventos de auditoría; también se comprobaron 9 usuarios de Auth. Con el rol autenticado, el asesor 2 vio sus 19 ventas y pudo ejecutar save_sale dentro de una transacción revertida; el rol anónimo no tuvo acceso. Esta prueba de base de datos no incluye el servicio HTTP de Auth ni equivale a reconstruir y validar todos los componentes de Supabase.

**RNF08 sigue pendiente en su redacción literal:** el documento solicita una copia diaria gestionada en la nube mediante el plan de pago de Supabase. El mecanismo local implementado es una alternativa y necesita aceptación explícita si se propone sustituir ese requisito. No se contrató un plan de pago como parte de esta corrección.

## Alcance pendiente de aceptación

- El protocolo `UAT-PENDIENTE.txt` está preparado para que la empresa ejecute las pruebas y registre su conformidad. No se atribuyen resultados a usuarios reales ni ahorro de tiempo sin esa evaluación.
- SISAC continúa operándose manualmente; el sistema no integra su API ni automatiza sus tareas.
- La interrupción física de Internet durante el envío debe comprobarse en la validación operativa. Las pruebas técnicas de errores y reintentos no sustituyen ese escenario completo.
- El correo para confirmar cuentas externas requiere configurar SMTP. Las cuentas ficticias utilizadas en las pruebas ya estaban habilitadas.

El repositorio conserva la configuración publicable en `.env` y una plantilla para instalaciones separadas en `.env.example`. Las contraseñas de las cuentas se entregan por separado. Vercel utiliza las variables configuradas en su panel.

## Despliegue en Vercel

Para publicar otra instalación, importe el repositorio, seleccione Vite y configure las dos variables publicables del proyecto Supabase en Vercel. La configuración versionada define el comando de compilación y la carpeta `dist`. Registre el dominio resultante en las URL de retorno de Auth.

La versión **1.3.1** aplica el celeste de Impacto Móvil a la interfaz.

La versión **1.3.0** del commit `d8d3306` se publicó en el despliegue `dpl_Gd5UHwaXP9cTabbNAaJERMgJH9TA` y habilitó el autocompletado de nombre y teléfono por DNI.

La versión anterior **1.2.0**, commit `5d900be` y despliegue `dpl_41CE2JTEsp8t3e5xz15GHhTRsq1Z`, introdujo el cronómetro y la exportación del Anexo 4.

La verificación de la versión 1.1.0 incluyó en el navegador el cambio de cuenta entre pestañas, el acceso del asesor a su propia cartera y la carga del reporte. Supabase tiene configuradas las URL de retorno de la aplicación. `.vercel/project.json` registra la vinculación local sin tokens.


## Código versionado

Repositorio privado: https://github.com/mesaresarroyo-7/impacto-movil, rama main. El código, pruebas, SQL e instrucciones están subidos y la referencia remota fue verificada. Las credenciales, datos locales y respaldos están excluidos del repositorio.
