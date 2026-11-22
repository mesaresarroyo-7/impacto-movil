# Impacto Móvil — versión 1.2.1

Sistema web para registrar, revisar y dar seguimiento a las ventas de Impacto Móvil. La interfaz usa React, TypeScript y Vite; Supabase proporciona autenticación y persistencia, con permisos por usuario, rol y equipo. El sistema requiere conexión a Internet.

**Aplicación publicada:** https://impacto-movil.vercel.app

**Repositorio privado de destino:** https://github.com/mesaresarroyo-7/impacto-movil

Los registros y las cuentas utilizados en la entrega son ficticios. Las credenciales de demostración están en el archivo local `CREDENCIALES.txt`, excluido de Git y del despliegue. Las cuentas de supervisión, control y asesoría permiten comprobar el acceso de cada rol.

## Medición de ventas para el Anexo 4

Cada venta nueva guarda el identificador de la compilación publicada y los segundos transcurridos en el navegador desde la apertura del formulario hasta el envío que se guarda. Supabase registra por separado la hora del primer guardado. Las correcciones conservan ambos valores originales. Las ventas históricas mantienen los datos que se recogieron en su momento.

Para una medición, los cuatro asesores usan el mismo código de jornada y la misma fase. En cada alta activan la opción del Anexo 4 y seleccionan su caso V01–V08. Para las tres ventas de comprobación del cronómetro (CP14), usen una jornada aparte. El supervisor puede consultar y descargar cada jornada desde **Reportes**. La ficha incluye campos para anotar las incidencias observadas. La jornada completa contiene 32 ventas, 16 móviles y 16 fijas.

## Cambios de la versión 1.1.0

- El cambio de identidad, incluso desde otra pestaña, reinicia el espacio privado y descarta respuestas de la sesión anterior.
- El detalle abierto recibe las actualizaciones del listado. Un conflicto ofrece **Actualizar detalle**; los formularios en edición conservan su borrador.
- Catálogo y usuarios comprueban la versión antes de guardar para evitar sobrescrituras entre supervisores.
- Las consultas extensas usan paginación por cursor para evitar repeticiones causadas por nuevas inserciones entre páginas.
- Los indicadores se recuperan después de un error temporal de auditoría.
- Se añadieron pruebas de regresión, concurrencia con ocho identidades y una alternativa de respaldo local cifrado.

## Uso en línea y en Windows

La dirección publicada funciona sin iniciar un servidor en el equipo. Inicie sesión con una cuenta habilitada.

Para ejecutar también el código local:

1. Abra esta carpeta y ejecute **INICIAR.cmd**.
2. Espere a que se abra **http://127.0.0.1:5173**.
3. Inicie sesión con una cuenta de `CREDENCIALES.txt`.
4. Al terminar, ejecute **DETENER.cmd**. Cerrar el navegador no detiene el servidor.

`INICIAR.cmd` inicia Vite en segundo plano y reutiliza una instancia propia. Si otro programa ocupa el puerto 5173, informa el conflicto. `DETENER.cmd` verifica la carpeta, fecha de creación y línea de comandos del proceso antes de detenerlo. Los registros locales están en `.local/server.log` y `.local/server-error.log`.

## Preparar otro equipo o proyecto

Instale Node.js compatible con las versiones fijadas y, desde esta carpeta, ejecute:

```powershell
npm ci
```

Copie `.env.example` como `.env.local` y configure `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`. La clave publicable permite que el navegador use las políticas del backend; no sustituye la creación de tablas, roles de aplicación ni usuarios. No incorpore al frontend contraseñas PostgreSQL, claves `service_role` o secretos administrativos.

En un proyecto Supabase nuevo, ejecute los archivos SQL en este orden:

1. `supabase/schema.sql`
2. `supabase/fixes.sql`
3. `supabase/review-hardening.sql`
4. `supabase/measurement.sql`
5. `supabase/measurement-export.sql`
6. `supabase/nombres-es-preparacion.sql`
7. `supabase/nombres-es.sql`

Después, aprovisione el equipo, catálogo y cuentas que correspondan, y configure las URL de retorno de Auth para el entorno elegido. Los archivos SQL establecen las tablas, restricciones, políticas y funciones; no conceden acceso a las cuentas de demostración de este proyecto en una instalación diferente.

Las cinco tablas de la aplicación son `public.equipos`, `public.usuarios`, `public.planes`, `public.ventas` y `public.historial`. Cada cuenta de Supabase Auth tiene su perfil comercial en `public.usuarios`. La aplicación sigue usando las funciones `save_sale`, `review_sale` y `export_measurement_run`.

Para actualizar una instalación de la versión 1.2.0, aplique el paso 6, publique la interfaz 1.2.1 y después aplique el paso 7. La interfaz consulta los nombres en español desde el paso 6 y reconoce los eventos de las tablas físicas en ambos idiomas. Tras el paso 7, las vistas con los nombres anteriores mantienen el acceso por REST. Las pestañas de una versión anterior deben recargarse para recibir los cambios en tiempo real, porque las vistas no emiten eventos de PostgreSQL.

```powershell
npm run dev
npm run check
npm run build
```

`dev` inicia Vite en `127.0.0.1:5173`. `check` comprueba TypeScript y `build` genera `dist/`. `vercel.json` define el build, la salida y las reglas de la aplicación publicada.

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

`npm test` ejecuta pruebas locales con servicios simulados y pruebas unitarias. Los otros comandos usan las cuentas ficticias del proyecto Supabase: crean registros de prueba, añaden auditoría y algunos cambian temporalmente datos administrativos para después restaurarlos. Ejecútelos exclusivamente en el entorno de demostración previsto. Los scripts de revisión y concurrencia requieren las cuentas indicadas en su configuración local.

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

No publique `.env.local`, `CREDENCIALES.txt`, `.local`, secretos ni respaldos. El repositorio conserva `.env.example` como plantilla sin secretos. `.vercelignore` limita los archivos enviados al alojamiento.

## Despliegue verificado de la versión 1.2.0

Versión **1.2.0**, despliegue de producción `dpl_41CE2JTEsp8t3e5xz15GHhTRsq1Z`, estado **READY**, en https://impacto-movil.vercel.app. La cuenta autorizada del equipo Safari publicó directamente el código del commit `5d900be` con Vercel CLI. El dominio público sirve el formulario con cronómetro y la exportación del Anexo 4.

La verificación de la versión 1.1.0 incluyó en el navegador el cambio de cuenta entre pestañas, el acceso del asesor a su propia cartera y la carga del reporte. Supabase tiene configuradas las URL de retorno de la aplicación. `.vercel/project.json` registra la vinculación local sin tokens.


## Código versionado

Repositorio privado: https://github.com/mesaresarroyo-7/impacto-movil, rama main. El código, pruebas, SQL e instrucciones están subidos y la referencia remota fue verificada. Las credenciales, datos locales y respaldos están excluidos del repositorio.
