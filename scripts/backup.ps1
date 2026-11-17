[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$runtimeDir = Join-Path $projectRoot '.local'
$configPath = Join-Path $runtimeDir 'backup-config.json'
$secretPath = Join-Path $runtimeDir 'backup-secret.xml'
$backupDir = Join-Path $runtimeDir 'backups'
$ownerTag = 'impacto-movil-local-backup-v1'
$temporaryFiles = [Collections.Generic.List[string]]::new()
$originalEnvironment = @{}
$environmentNames = @('PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE','PGSSLROOTCERT','PGCONNECT_TIMEOUT','PGSERVICE','PGSERVICEFILE','PGPASSFILE')
$plainBytes = $null
$encryptedBytes = $null
$credential = $null
$startedAt = [DateTime]::UtcNow
$completed = $false

function Resolve-ProjectPath([string]$value) {
    if ([string]::IsNullOrWhiteSpace($value)) { throw 'Una ruta del respaldo no está configurada.' }
    $resolved = if ([IO.Path]::IsPathRooted($value)) { [IO.Path]::GetFullPath($value) } else { [IO.Path]::GetFullPath((Join-Path $projectRoot $value)) }
    if (-not $resolved.StartsWith($projectRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Las rutas de respaldo deben estar dentro de la carpeta de Impacto Movil.'
    }
    return $resolved
}

function Assert-RegularDirectory([string]$path) {
    $item = Get-Item -LiteralPath $path
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'La carpeta de respaldo no puede ser un enlace ni un punto de redirección.'
    }
}

function Assert-OwnedBackupPath([string]$path) {
    $absolute = [IO.Path]::GetFullPath($path)
    if (-not [string]::Equals([IO.Path]::GetDirectoryName($absolute), $backupDir, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Ruta de archivo fuera de la carpeta de respaldos.'
    }
    if ([IO.Path]::GetFileName($absolute) -notmatch '^impacto-movil-\d{8}T\d{9}Z-[0-9a-f]{32}\.(dump|dump\.dpapi|json|dump\.dpapi\.pending|json\.pending)$') {
        throw 'El archivo no pertenece a este proceso de respaldo.'
    }
    return $absolute
}

function Remove-OwnedBackupFile([string]$path) {
    $absolute = Assert-OwnedBackupPath $path
    if (Test-Path -LiteralPath $absolute -PathType Leaf) {
        $item = Get-Item -LiteralPath $absolute
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'No se elimina un archivo de respaldo que sea un enlace.' }
        Remove-Item -LiteralPath $absolute -Force
    }
}

try {
    if ($env:OS -ne 'Windows_NT') { throw 'Este respaldo usa DPAPI y sólo puede ejecutarse en Windows.' }
    foreach ($path in @($configPath, $secretPath)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Falta configurar .local/backup-config.json o .local/backup-secret.xml.' }
    }
    Assert-RegularDirectory $runtimeDir
    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
    foreach ($key in @('host','port','database','user','pgBin','sslRootCert')) {
        if (-not $config.PSObject.Properties[$key] -or [string]::IsNullOrWhiteSpace([string]$config.$key)) { throw "Falta la opción pública '$key' en backup-config.json." }
    }
    if ([string]$config.host -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { throw 'El servidor PostgreSQL configurado no es un nombre válido.' }
    $portNumber = 0
    if (-not [int]::TryParse([string]$config.port, [ref]$portNumber) -or $portNumber -lt 1 -or $portNumber -gt 65535) { throw 'El puerto PostgreSQL configurado no es válido.' }
    if ($config.PSObject.Properties['backupDir'] -and -not [string]::Equals((Resolve-ProjectPath ([string]$config.backupDir)), $backupDir, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'backupDir debe apuntar a .local/backups dentro del proyecto.'
    }
    $pgBin = Resolve-ProjectPath ([string]$config.pgBin)
    $caPath = Resolve-ProjectPath ([string]$config.sslRootCert)
    $pgDumpPath = Join-Path $pgBin 'pg_dump.exe'
    $pgRestorePath = Join-Path $pgBin 'pg_restore.exe'
    foreach ($path in @($pgDumpPath, $pgRestorePath, $caPath)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Faltan las herramientas PostgreSQL o el certificado CA configurado.' }
    }
    $credential = Import-Clixml -LiteralPath $secretPath
    if ($credential -isnot [Management.Automation.PSCredential] -or $credential.Password.Length -eq 0) {
        throw 'backup-secret.xml debe contener un PSCredential protegido con DPAPI para este usuario de Windows.'
    }
    if (-not [string]::Equals($credential.UserName, [string]$config.user, [StringComparison]::Ordinal)) {
        throw 'El usuario del secreto no coincide con el usuario PostgreSQL de backup-config.json.'
    }
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    Assert-RegularDirectory $backupDir

    # Las variables sólo existen en este proceso y se restauran siempre al terminar.
    foreach ($name in $environmentNames) { $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    [Environment]::SetEnvironmentVariable('PGHOST', [string]$config.host, 'Process')
    [Environment]::SetEnvironmentVariable('PGPORT', [string]$portNumber, 'Process')
    [Environment]::SetEnvironmentVariable('PGDATABASE', [string]$config.database, 'Process')
    [Environment]::SetEnvironmentVariable('PGUSER', [string]$config.user, 'Process')
    [Environment]::SetEnvironmentVariable('PGSSLMODE', 'verify-full', 'Process')
    [Environment]::SetEnvironmentVariable('PGSSLROOTCERT', $caPath, 'Process')
    [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT', '20', 'Process')
    foreach ($name in @('PGSERVICE','PGSERVICEFILE','PGPASSFILE')) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
    try { [Environment]::SetEnvironmentVariable('PGPASSWORD', [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer), 'Process') }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }

    $baseName = 'impacto-movil-' + $startedAt.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N')
    $dumpPath = Assert-OwnedBackupPath (Join-Path $backupDir ($baseName + '.dump'))
    $encryptedPath = Assert-OwnedBackupPath (Join-Path $backupDir ($baseName + '.dump.dpapi'))
    $metadataPath = Assert-OwnedBackupPath (Join-Path $backupDir ($baseName + '.json'))
    $encryptedPending = Assert-OwnedBackupPath ($encryptedPath + '.pending')
    $metadataPending = Assert-OwnedBackupPath ($metadataPath + '.pending')
    $temporaryFiles.Add($dumpPath)
    $temporaryFiles.Add($encryptedPending)
    $temporaryFiles.Add($metadataPending)

    $dumpArguments = @('--format=custom','--compress=6','--no-owner','--no-password','--schema=public','--schema=private','--schema=auth','--file', $dumpPath)
    $nativePreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $dumpDiagnostics = & $pgDumpPath @dumpArguments 2>&1; $dumpExit = $LASTEXITCODE }
    finally { $ErrorActionPreference = $nativePreference }
    if ($dumpExit -ne 0 -or -not (Test-Path -LiteralPath $dumpPath -PathType Leaf)) {
        throw "pg_dump no completó la copia (código $dumpExit). Revise servidor, credencial, certificado y versión de PostgreSQL."
    }
    $ErrorActionPreference = 'Continue'
    try { $tocLines = @(& $pgRestorePath --list $dumpPath 2>&1); $listExit = $LASTEXITCODE }
    finally { $ErrorActionPreference = $nativePreference }
    if ($listExit -ne 0) { throw 'El archivo generado no pudo verificarse con pg_restore --list.' }
    $entries = @($tocLines | ForEach-Object { [string]$_ } | Where-Object { $_ -match '^\d+;' })
    if ($entries.Count -eq 0) { throw 'El archivo generado no contiene objetos restaurables.' }
    $tableDataEntries = @($entries | Where-Object { $_ -match '\sTABLE DATA\s' })
    $schemaCounts = [ordered]@{}
    foreach ($schema in @('public','private','auth')) {
        $schemaCounts[$schema] = [ordered]@{
            tableDefinitions = @($entries | Where-Object { $_ -match ("\sTABLE " + $schema + "\s") }).Count
            tableDataEntries = @($entries | Where-Object { $_ -match ("\sTABLE DATA " + $schema + "\s") }).Count
        }
    }
    $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $plainBytes = [IO.File]::ReadAllBytes($dumpPath)
    Add-Type -AssemblyName System.Security
    $encryptedBytes = [Security.Cryptography.ProtectedData]::Protect($plainBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($encryptedPending, $encryptedBytes)
    $encryptedHash = (Get-FileHash -LiteralPath $encryptedPending -Algorithm SHA256).Hash.ToLowerInvariant()
    $finishedAt = [DateTime]::UtcNow
    $metadata = [ordered]@{
        owner = $ownerTag
        formatVersion = 1
        startedAtUtc = $startedAt.ToString('o')
        completedAtUtc = $finishedAt.ToString('o')
        database = [string]$config.database
        host = [string]$config.host
        schemas = @('public','private','auth')
        encryptedFile = [IO.Path]::GetFileName($encryptedPath)
        encryption = 'Windows DPAPI CurrentUser'
        dumpFormat = 'PostgreSQL custom; no-owner; ACL preserved'
        aclIncluded = $true
        aclEntries = @($entries | Where-Object { $_ -match '\sACL\s' }).Count
        dumpSha256 = $dumpHash
        encryptedSha256 = $encryptedHash
        dumpBytes = $plainBytes.LongLength
        encryptedBytes = $encryptedBytes.LongLength
        archiveEntries = $entries.Count
        tableDataEntries = $tableDataEntries.Count
        schemaCounts = $schemaCounts
        countMeaning = 'Conteos de objetos y bloques TABLE DATA del índice del archivo; no son conteos de filas.'
        retentionDays = 7
    }
    [IO.File]::WriteAllText($metadataPending, ($metadata | ConvertTo-Json -Depth 6), [Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $encryptedPending -Destination $encryptedPath
    try { Move-Item -LiteralPath $metadataPending -Destination $metadataPath }
    catch { Remove-OwnedBackupFile $encryptedPath; throw }
    $completed = $true

    # Retención sólo después de producir y verificar la nueva copia.
    $cutoff = $finishedAt.AddDays(-7)
    foreach ($metadataFile in Get-ChildItem -LiteralPath $backupDir -File -Filter 'impacto-movil-*.json') {
        try {
            $ownedMetaPath = Assert-OwnedBackupPath $metadataFile.FullName
            if ([string]::Equals($ownedMetaPath, $metadataPath, [StringComparison]::OrdinalIgnoreCase)) { continue }
            $old = Get-Content -LiteralPath $ownedMetaPath -Raw | ConvertFrom-Json
            if ($old.owner -ne $ownerTag -or $old.formatVersion -ne 1) { continue }
            $oldFinished = [DateTime]::Parse($old.completedAtUtc, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
            if ($oldFinished -ge $cutoff) { continue }
            $expectedEncryptedName = [IO.Path]::GetFileNameWithoutExtension($ownedMetaPath) + '.dump.dpapi'
            if ($old.encryptedFile -ne $expectedEncryptedName) { continue }
            $oldEncryptedPath = Assert-OwnedBackupPath (Join-Path $backupDir $expectedEncryptedName)
            if (Test-Path -LiteralPath $oldEncryptedPath -PathType Leaf) {
                if ((Get-FileHash -LiteralPath $oldEncryptedPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $old.encryptedSha256) { continue }
                Remove-OwnedBackupFile $oldEncryptedPath
            }
            Remove-OwnedBackupFile $ownedMetaPath
        } catch { Write-Warning 'Se conservó un respaldo antiguo que no pudo verificarse para la retención.' }
    }
    Write-Output ('Respaldo cifrado creado: ' + $encryptedPath)
    Write-Output ('Metadatos de verificación: ' + $metadataPath)
} catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    exit 1
} finally {
    foreach ($name in $originalEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process') }
    if ($null -ne $plainBytes) { [Array]::Clear($plainBytes, 0, $plainBytes.Length) }
    if ($null -ne $encryptedBytes) { [Array]::Clear($encryptedBytes, 0, $encryptedBytes.Length) }
    $cleanupFailed = $false
    foreach ($path in $temporaryFiles) {
        try { Remove-OwnedBackupFile $path } catch { $cleanupFailed = $true; Write-Warning 'No se pudo retirar un archivo temporal propio. Revise .local/backups antes de compartir la carpeta.' }
    }
    $credential = $null
    $dumpDiagnostics = $null
    if ($cleanupFailed) { exit 2 }
}
