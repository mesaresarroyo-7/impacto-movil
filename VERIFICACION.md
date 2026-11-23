# Verificación técnica de Impacto Móvil

## Versión 1.3.0 del 23 de noviembre de 2026

El dominio https://impacto-movil.vercel.app sirve el despliegue `dpl_Gd5UHwaXP9cTabbNAaJERMgJH9TA`, compilado desde el commit `d8d3306`. Supabase tiene la migración `autocompletado_dni_impacto_movil` y la función `consulta-dni` con verificación JWT habilitada.

Pasaron 32 pruebas locales y 35 comprobaciones en PostgreSQL 17 aislado. Se verificaron el aislamiento por asesor, la recuperación del teléfono tras guardar, el reintento de la misma solicitud y la conservación de las mediciones. En producción se probaron la API, los permisos y el formulario con datos ficticios. El DNI recurrente completó el nombre y el teléfono, el DNI nuevo completó el nombre y un DNI sin coincidencia dejó los campos editables. Las 119 ventas anteriores conservaron sus datos.

## Versión 1.2.0 del 21 de noviembre de 2026

Vercel compiló el código del commit `5d900bef0dbca55aa87092538b9e0885ded1bde5` como una publicación directa del equipo Safari. El despliegue `dpl_41CE2JTEsp8t3e5xz15GHhTRsq1Z` está publicado en https://impacto-movil.vercel.app. El dominio público respondió con la versión 1.2.0, el formulario con cronómetro y la descarga del Anexo 4.

La compilación de producción y las 25 pruebas locales pasaron. Las pruebas del formulario comprueban el inicio del cronómetro, los errores de validación, el reintento, la recuperación de un borrador y la conservación de la medición original cuando se corrige una venta. Las del Anexo 4 cubren la selección de fase y jornada, la descarga parcial y la comparación con los casos V01–V08.

En PostgreSQL 17 local se verificaron la repetición de una misma solicitud, el rechazo de un caso duplicado para el mismo asesor, la conservación del plan original y el conteo exclusivo de las correcciones del asesor. Una venta de otra jornada y las ventas ordinarias quedan fuera de la exportación.

En el proyecto Supabase de la aplicación se comprobaron los cinco campos nuevos y la función de exportación. Las 55 ventas anteriores conservaron sus datos sin medición retroactiva. Un supervisor consultó una jornada vacía y la base denegó la misma operación al asesor. Las pruebas técnicas usan datos de prueba. Las fichas de CP14 y las dos jornadas de 32 operaciones se completan con las personas que participan en la medición.

## Versión 1.1.0

Fecha: **16 de noviembre de 2026, America/Lima**.

Esta verificación usa datos y cuentas ficticios. Documenta pruebas técnicas del equipo de desarrollo; la aceptación de la empresa y la medición del beneficio operativo siguen pendientes.

## Resultado de las comprobaciones

| Comprobación | Resultado |
| --- | --- |
| TypeScript y build de distribución | Aprobados |
| Regresión de componentes | 10/10 aprobadas |
| Pruebas unitarias de administración/paginación por cursor | 7/7 aprobadas |
| Integración real con Supabase | 17/17 aprobadas |
| Reglas comerciales adicionales | 10/10 aprobadas |
| Revisión adicional de integridad y concurrencia administrativa | 9/9 aprobadas |
| Criterios de concurrencia con ocho identidades | 3/3 aprobados |

Ejecución reproducible:

```powershell
npm test
npm run check
npm run build
npm run test:integration
npm run test:extra
npm run test:revision
npm run test:concurrencia
```

Las pruebas locales simulan los servicios para controlar respuestas tardías y errores. Las pruebas de integración escriben datos ficticios y eventos de auditoría en Supabase; algunos casos modifican temporalmente valores administrativos y los restauran. No deben ejecutarse contra una operación con datos reales sin preparar un entorno de pruebas.

## Correcciones comprobadas

- **Aislamiento de identidad:** el espacio privado se reinicia al cambiar de cuenta, incluso mediante eventos de otra pestaña. Se descartan respuestas antiguas de sesión, perfil y consultas. La salida y entrada de la misma cuenta también descarta los modales anteriores.
- **Actualización del detalle:** el detalle sigue la versión disponible en el listado, mientras que un formulario en edición conserva sus datos. Los conflictos ofrecen actualización explícita antes de repetir una revisión.
- **Administración concurrente:** catálogo y perfiles usan control de versión. Un formulario antiguo no debe recuperar un precio, rol o activación sobrescribiendo el cambio de otro supervisor.
- **Paginación:** las consultas utilizan cursor en lugar de desplazamientos por cantidad de filas; las pruebas cubren inserciones durante la lectura.
- **Recuperación del reporte:** el indicador de correcciones vuelve a mostrar datos después de una consulta de auditoría exitosa.

Los controles de servidor mantienen permisos por equipo y propietario, validación comercial, precio contratado histórico y auditoría de las operaciones. Las pruebas de integración incluyen rechazo de accesos del asesor a ventas ajenas, escalamiento de rol, alteración directa de precio/estado e inserción de historial desde el cliente.

## Concurrencia y rendimiento

La prueba de esta versión utilizó **ocho identidades autenticadas distintas**: cuatro asesores y cuatro usuarios de mesa de control. Ejecutó **40 operaciones**, repartidas en **20 guardados y 20 consultas**, con sesiones concurrentes.

| Medida | Resultado observado |
| --- | --- |
| Operaciones completadas | 40/40 |
| Operaciones en menos de tres segundos | 40/40 |
| Percentil 95 | 240.08 ms |
| Máximo | 249.06 ms |

Esta evidencia amplía la prueba inicial, que solo lanzaba ocho consultas simultáneas usando dos clientes. El resultado actual cubre el escenario técnico preparado para RNF03/RNF04; no garantiza rendimiento para cualquier volumen, conexión o carga futura y no constituye una prueba de aceptación de usuarios.

## Prueba en la aplicación publicada

Aplicación: https://impacto-movil.vercel.app

Despliegue de producción **1.1.0**: `dpl_YNLfxLRkXBG9BS7p8xF6mYUqyqPn`, estado **READY**.

Se ejecutó el siguiente caso real en navegador:

1. Un supervisor abrió el detalle de una venta del asesor 4.
2. Desde una segunda pestaña se cerró la sesión y se inició sesión como asesor 2.
3. La primera pestaña quedó sin el modal anterior (**0**), sin la referencia de la venta ajena (**0**) y sin el menú administrativo (**0**).
4. El asesor vio **19 ventas propias**, frente a **53 ventas** disponibles para supervisión en ese momento.

El reporte cargó y mostró **11 % de registros corregidos** con el conjunto ficticio disponible. La captura de consola revisada registró **0 errores** durante ese recorrido. Estos conteos corresponden al estado de la demostración en la prueba y pueden cambiar cuando se registren más operaciones.

En la entrega inicial también se comprobaron desde la interfaz el alta de hogar con TV y precio automático, la validación, la corrección y reenvío de una venta observada, filtros, CSV, catálogo, usuarios, bitácora y actualización en tiempo real. Se revisaron escritorio de 1440 px y pantalla de 402 px; las tablas anchas se desplazan dentro de su contenedor.

## Respaldo y restauración

La tarea de Windows **ImpactoMovilRespaldoDiario** está configurada para las **23:00** y conserva copias durante siete días. Se probó su ejecución real, con resultado `LastTaskResult=0`; el siguiente disparo quedó programado para el 16 de noviembre de 2026 a las 23:00, hora local. Para ejecutarse necesita el equipo encendido, la sesión del usuario de Windows y conexión a Internet. La credencial y la copia se protegen con **DPAPI CurrentUser**.

La copia contiene los esquemas `public`, `private` y `auth`, con datos, funciones, restricciones, índices, políticas y permisos GRANT/REVOKE. No contiene archivos de Storage, configuración de proveedores de identidad, SMTP, secretos de la plataforma, Edge Functions, DNS ni configuración de Vercel. El procedimiento está en `scripts/respaldo-README.txt`.

En una restauración aislada en PostgreSQL local se contrastaron conteos y huellas de datos, con coincidencia de:

| Tabla de la aplicación | Filas verificadas |
| --- | --- |
| Equipos de trabajo | 1 |
| Ventas | 53 |
| Perfiles | 9 |
| Planes | 7 |
| Auditoría | 98 |

El archivo lógico comprobado tenía 191113 bytes antes del cifrado, 60 entradas de permisos ACL y 32 bloques TABLE DATA. Se restauraron los permisos y se verificaron las cinco tablas de la aplicación con RLS habilitado, además de los 9 usuarios del esquema Auth. En la base aislada, la ejecución bajo el rol authenticated permitió al asesor 2 consultar sus 19 ventas y ejecutar save_sale; la escritura de prueba se revirtió. El rol anon no tuvo acceso a las ventas.

La comparación de datos, RLS y las tres comprobaciones de permisos aprobadas se conservan en `.local/verificacion-restauracion.json` (`success=true`, `aclIncluded=true`, `archiveAclEntries=60`). Esta prueba incluye permisos de base de datos; no incluye el servicio HTTP de Auth ni demuestra la reconstrucción de todos los componentes de Supabase, PostgREST y Realtime.

**RNF08 literal no queda cerrado:** exige respaldo diario gestionado en la nube con siete días de retención del plan de pago de Supabase. El respaldo local ejecutado es una alternativa implementada y probada en el alcance descrito. Sustituir el requisito exige acuerdo y actualización del documento; tampoco elimina la dependencia del equipo y del perfil DPAPI.

## Reproducción y entrega

Para un proyecto Supabase nuevo, seguir el orden de los archivos SQL de la sección «Preparar otro equipo o proyecto» del README. Configurar las cuentas, equipo, catálogo y URL de Auth de esa instalación. El frontend requiere `.env.local` con URL y clave publicable; las credenciales administrativas quedan fuera del código.

El código y sus instrucciones fueron enviados al repositorio privado https://github.com/mesaresarroyo-7/impacto-movil, rama main. El commit de la entrega de código es bddcc70baae406ab170fc294fc5a3b2ea4776367; la referencia remota coincidió con el commit local. Se incluyeron 51 archivos y se verificó la exclusión de credenciales, variables locales, respaldos y datos de .local.

`INICIAR.cmd` y `DETENER.cmd` cuentan con la prueba previa de inicio, reutilización de una instancia propia y apagado. La aplicación publicada puede usarse directamente desde su URL sin iniciar Vite en el equipo.

## Pendientes operativos

- **UAT y conformidad:** `UAT-PENDIENTE.txt` contiene el protocolo para los cuatro asesores y los cuatro controles. La empresa debe ejecutar los casos y registrar su decisión; no se han rellenado resultados o firmas en su nombre.
- **Beneficio medido:** no se declara ahorro de tiempo o reducción de errores obtenidos con personas reales. La captura del formulario y los 25 minutos del proceso que incluye SISAC no son mediciones equivalentes.
- **Conexión:** falta el escenario operativo de interrupción física de Internet durante un envío, con observación de su recuperación.
- **Correo:** falta configurar SMTP para las confirmaciones de cuentas externas.
- **Recuperación completa:** la restauración PostgreSQL local no valida por sí sola una reconstrucción de todos los servicios Supabase; el RNF08 de respaldo gestionado conserva el pendiente indicado.
- **SISAC:** permanece fuera de la integración automática y se opera manualmente.




