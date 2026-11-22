RESPALDOS LOCALES DE IMPACTO MOVIL

Alcance
- scripts/backup.ps1 crea una copia PostgreSQL custom de los esquemas public,
  private y auth mediante pg_dump. Incluye los datos de autenticación de auth,
  las tablas de la aplicación, funciones, restricciones, índices, políticas y
  ACL (GRANT/REVOKE) incluidas en esos esquemas.
- Incluye TODOS los datos de auth presentes en el proyecto; no es un archivo
  para compartir ni debe subirse al repositorio o a Vercel.
- La copia usa una instantánea consistente de PostgreSQL. Los conteos del JSON
  se refieren a objetos y bloques TABLE DATA de pg_restore --list, no a filas.
- La contraseña PostgreSQL se obtiene de un PSCredential guardado con
  Export-Clixml y protegido por DPAPI. Sólo se pasa a pg_dump a través del
  entorno temporal del proceso; las variables se restauran al terminar.
- TLS verifica certificado y nombre del servidor (sslmode=verify-full), usando
  .local/supabase-ca.crt. No se debe bajar el modo de verificación.
- La copia se cifra con Windows DPAPI CurrentUser. Para descifrarla se necesita
  el mismo usuario de Windows y su material de claves DPAPI, normalmente en el
  mismo equipo. Copiar los archivos a otro equipo no garantiza recuperación.

Configuración pública: .local/backup-config.json
Ejemplo de estructura; deben conservarse el servidor y usuario reales aprobados
para este proyecto, sin colocar la contraseña en este archivo:
{
  "host": "SERVIDOR_POSTGRES_CONFIGURADO",
  "port": 5432,
  "database": "postgres",
  "user": "USUARIO_POSTGRES_CONFIGURADO",
  "pgBin": ".local/pgsql/bin",
  "sslRootCert": ".local/supabase-ca.crt",
  "backupDir": ".local/backups"
}

Preparación del secreto (una sola vez, en una consola local del usuario que
posteriormente ejecutará la tarea):
  $credencialRespaldo = Get-Credential -UserName 'USUARIO_POSTGRES_CONFIGURADO'
  $credencialRespaldo | Export-Clixml -LiteralPath '.local/backup-secret.xml'
El usuario del PSCredential debe coincidir con config.user. La contraseña se
escribe en el cuadro protegido de Get-Credential; nunca en el archivo JSON,
argumentos de línea de comandos, repositorio o archivo de registro.

Ejecución manual, desde la carpeta Impacto Movil:
  powershell.exe -NoProfile -File .\scripts\backup.ps1

El script no instala ni programa tareas. Si se programa con el Programador de
Tareas, debe ejecutarse con el MISMO usuario de Windows que creó el secreto,
con acceso a su perfil DPAPI y conectividad a PostgreSQL. No usar SYSTEM ni otro
usuario. Una frecuencia diaria requiere que el equipo pueda ejecutar la tarea;
si está apagado o sin Internet, debe ejecutarse al volver a estar disponible.

Archivos generados
- .local/backups/impacto-movil-FECHA-IDENTIFICADOR.dump.dpapi
- .local/backups/impacto-movil-FECHA-IDENTIFICADOR.json
El JSON guarda fechas UTC, tamaños, SHA256 del dump original y del archivo
cifrado, esquemas y conteos del índice. No contiene contraseña ni filas.
La retención es de siete días: se retiran exclusivamente pares propios antiguos
que pasan las comprobaciones de propietario, nombre y SHA256, y sólo después de
crear una copia nueva válida. Un fallo no elimina las copias anteriores.
El dump temporal sin cifrar se elimina al terminar, incluso ante errores. Si no
puede eliminarse, el script lo informa: atender ese aviso antes de compartir o
copiar la carpeta. La eliminación normal no garantiza borrado físico seguro en
el disco; se recomienda la protección del volumen de Windows.

PRUEBA DE RESTAURACIÓN EN UN ENTORNO AISLADO
1. Elegir un par .dump.dpapi y .json válido, y conservar intactos los originales.
2. Trabajar con el mismo usuario de Windows. Comparar SHA256 del archivo cifrado
   contra encryptedSha256 del JSON usando Get-FileHash -Algorithm SHA256.
3. Descifrar en una carpeta temporal privada dentro de .local. Ejemplo con rutas
   explícitas seleccionadas para esa copia:
     Add-Type -AssemblyName System.Security
     $bytesCifrados = [IO.File]::ReadAllBytes('RUTA_COMPLETA.dump.dpapi')
     $bytesRestauracion = [Security.Cryptography.ProtectedData]::Unprotect(
       $bytesCifrados, $null,
       [Security.Cryptography.DataProtectionScope]::CurrentUser)
     [IO.File]::WriteAllBytes('RUTA_TEMPORAL_PRIVADA.dump', $bytesRestauracion)
     [Array]::Clear($bytesRestauracion, 0, $bytesRestauracion.Length)
   Comparar el SHA256 del archivo descifrado contra dumpSha256 del JSON.
4. Con la versión PostgreSQL compatible, comprobar el índice:
     .\.local\pgsql\bin\pg_restore.exe --list 'RUTA_TEMPORAL_PRIVADA.dump'
   Comparar número de entradas, bloques TABLE DATA, entradas ACL y esquemas
   con el JSON. Una copia antigua marcada no-acl no conserva permisos: generar
   y probar una copia nueva con aclIncluded=true.
5. Crear o usar una instancia de prueba separada de producción. Un PostgreSQL
   vacío requiere primero los roles, extensiones y dependencias que Supabase
   administra fuera de public/private/auth. Los esquemas pueden tener referencias
   a esos objetos: el dump no recrea toda la plataforma Supabase. Preparar una
   instancia compatible y revisar el índice antes de importar.
   Para el laboratorio LOCAL puede ejecutarse scripts/restore-lab-roles.sql
   desde postgres sobre una base llamada impacto_restore o impacto_restore_*:
     .\.local\pgsql\bin\psql.exe --dbname 'impacto_restore_ACL' -v ON_ERROR_STOP=1 --file .\scripts\restore-lab-roles.sql
   El script crea sólo roles NOLOGIN sin contraseñas. Se limita a loopback o
   socket local y no altera roles existentes. Si la copia requiere un rol
   adicional, identificarlo en el error/ACL y crear sólo ese nombre en el
   laboratorio. No usar este script para configurar permisos en producción.
6. Configurar PGHOST/PGPORT/PGDATABASE/PGUSER y TLS para esa instancia aislada;
   aportar su contraseña temporalmente sin escribirla en la línea de comandos.
   Restaurar una sola vez en el destino preparado:
     .\.local\pgsql\bin\pg_restore.exe --no-owner --exit-on-error `
       --dbname 'impacto_restore_ACL' 'RUTA_TEMPORAL_PRIVADA.dump'
   NO añadir --no-acl: se deben restaurar los GRANT/REVOKE del archivo. Los
   roles referenciados deben existir antes de importar. --no-owner asigna los
   objetos al rol que restaura; usar postgres en este laboratorio.
   No ejecutar --clean ni reutilizar la dirección de producción durante esta
   prueba. Si falla, examinar la dependencia y repetir en un destino nuevo.
7. Confirmar tablas, claves, RLS, funciones e historial; contrastar los datos
   ficticios esperados y probar login/permisos en la instancia compatible.
   Tras la migración de nombres, las tablas con datos del esquema public son
   equipos, usuarios, planes, ventas e historial. Una copia anterior conserva
   los nombres vigentes en su fecha. Para probarla con la interfaz 1.2.1,
   aplicar en el destino de prueba los pasos de actualización del README.
   Registrar fecha, versión, destino aislado, resultados y responsable. Tener
   un archivo legible no equivale por sí solo a una restauración comprobada.
8. Retirar las variables de contraseña y los archivos temporales descifrados
   usando Remove-Item -LiteralPath con la ruta absoluta verificada dentro de
   .local. Conservar el par cifrado original y la evidencia de la prueba.

Límites de recuperación
- No incluye los objetos binarios de Supabase Storage ni el esquema storage.
- No incluye configuración del proyecto, SMTP, proveedores OAuth, URLs de Auth,
  secretos, Edge Functions, facturación, DNS, Vercel ni claves del sistema.
- Conserva los GRANT/REVOKE y políticas RLS, pero no crea roles globales, sus
  contraseñas/membresías ni extensiones externas. --no-owner cambia el dueño de
  los objetos al restaurador; usar postgres en el laboratorio y revisar las
  funciones SECURITY DEFINER. El script de roles local prepara sólo los nombres
  de dependencia; no replica atributos privilegiados ni una plataforma Supabase.
- Probar SET ROLE authenticated/anon, permisos y funciones después de importar.
  Restaurar datos y ACL en PostgreSQL no configura por sí solo Auth, PostgREST,
  Realtime ni Storage. Una restauración operativa completa requiere una instancia
  Supabase compatible y la verificación de login/API extremo a extremo.
- Una tarea local depende del equipo, conexión y perfil Windows. Un daño del
  disco o pérdida del perfil DPAPI puede impedir recuperar ambas copias y claves.
- Este mecanismo NO es una copia diaria gestionada en la nube con siete días de
  retención del plan de pago de Supabase. El RNF08 literal del documento sigue
  requiriendo esa solución o una modificación explícita y validada del requisito.
- La programación y las pruebas de restauración se documentan aparte: la sola
  existencia de este script no demuestra que ya se ejecutaron satisfactoriamente.
