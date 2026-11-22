param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$runtimeDir = Join-Path $projectRoot '.local'
$statePath = Join-Path $runtimeDir 'server.json'
$baseUrl = 'http://127.0.0.1:5173'

function Get-OwnedProcess($state) {
    if ($null -eq $state -or $state.root -ne $projectRoot) { return $null }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($state.processId)" -ErrorAction SilentlyContinue
    if ($null -eq $process -or $null -eq $process.CommandLine) { return $null }
    $rootMatch = $process.CommandLine.IndexOf($projectRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0
    $commandMatch = $process.CommandLine -like '*npm.cmd run dev*'
    $creationMatch = $process.CreationDate.ToUniversalTime().ToString('o') -eq $state.createdAt
    if ($rootMatch -and $commandMatch -and $creationMatch) { return $process }
    return $null
}

function Get-ServerProcessIds([int]$rootProcessId) {
    $allProcesses = @(Get-CimInstance Win32_Process)
    $ids = [Collections.Generic.List[int]]::new()
    $ids.Add($rootProcessId)
    for ($index = 0; $index -lt $ids.Count; $index++) {
        foreach ($child in $allProcesses) {
            if ([int]$child.ParentProcessId -eq $ids[$index] -and -not $ids.Contains([int]$child.ProcessId)) {
                $ids.Add([int]$child.ProcessId)
            }
        }
    }
    return $ids.ToArray()
}

try {
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Instale Node.js y vuelva a abrir INICIAR.cmd.' }
    New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
    $state = $null
    if (Test-Path -LiteralPath $statePath) {
        try { $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json } catch { $state = $null }
    }
    $runningProcess = Get-OwnedProcess $state
    $listeners = @(Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)
    if ($null -ne $runningProcess) {
        $ownedIds = @(Get-ServerProcessIds ([int]$runningProcess.ProcessId))
        if (-not ($listeners | Where-Object { $ownedIds -contains [int]$_.OwningProcess })) {
            throw 'El servidor registrado sigue activo pero no responde en el puerto 5173. Ejecute DETENER.cmd y revise .local\server-error.log.'
        }
        Write-Host "Impacto Movil ya esta disponible en $baseUrl"
        if (-not $NoBrowser) { Start-Process $baseUrl }
        exit 0
    }
    if ($listeners.Count -gt 0) { throw 'El puerto 5173 esta ocupado por otro proceso. No se cerrara ese proceso. Libere el puerto y vuelva a intentar.' }
    $installedLock = Get-Item -LiteralPath (Join-Path $projectRoot 'node_modules\.package-lock.json') -Force -ErrorAction SilentlyContinue
    $projectLock = Get-Item -LiteralPath (Join-Path $projectRoot 'package-lock.json')
    if (-not $installedLock -or $installedLock.LastWriteTimeUtc -lt $projectLock.LastWriteTimeUtc -or
        -not (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules\vite\bin\vite.js'))) {
        Write-Host 'Preparando las dependencias de Impacto Movil...'
        Push-Location -LiteralPath $projectRoot
        try {
            & npm.cmd ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw 'No se pudieron preparar las dependencias. Compruebe Node.js y su conexion a Internet.' }
        } finally {
            Pop-Location
        }
    }
    if (Test-Path -LiteralPath $statePath) { Remove-Item -LiteralPath $statePath }
    $commandLine = '/d /s /c "cd /d "' + $projectRoot + '" && npm.cmd run dev"'
    $launchProcess = Start-Process -FilePath $env:ComSpec -ArgumentList $commandLine -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimeDir 'server.log') -RedirectStandardError (Join-Path $runtimeDir 'server-error.log')
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $($launchProcess.Id)"
    if ($null -eq $processInfo) { throw 'El servidor no pudo arrancar. Revise los archivos de registro en .local.' }
    @{ processId = $launchProcess.Id; root = $projectRoot; createdAt = $processInfo.CreationDate.ToUniversalTime().ToString('o'); url = $baseUrl } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
    $ready = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($launchProcess.HasExited) { break }
        try {
            $ownedIds = @(Get-ServerProcessIds $launchProcess.Id)
            $listener = Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue | Where-Object { $ownedIds -contains [int]$_.OwningProcess }
            if ($listener) {
                $response = Invoke-WebRequest -Uri $baseUrl -UseBasicParsing -TimeoutSec 2
                if ($response.StatusCode -eq 200) { $ready = $true; break }
            }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) {
        & (Join-Path $PSScriptRoot 'stop.ps1')
        throw 'El servidor no estuvo listo a tiempo. Revise .local\server.log y .local\server-error.log.'
    }
    Write-Host "Impacto Movil iniciado en $baseUrl"
    if (-not $NoBrowser) { Start-Process $baseUrl }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
