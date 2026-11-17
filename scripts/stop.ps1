$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$statePath = Join-Path $projectRoot '.local\server.json'
try {
    if (-not (Test-Path -LiteralPath $statePath)) {
        Write-Host 'No hay un servidor de Impacto Movil registrado por INICIAR.cmd.'
        exit 0
    }
    $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    if ($state.root -ne $projectRoot) { throw 'El registro pertenece a otra carpeta. No se cerrara ningun proceso.' }
    $serverProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($state.processId)" -ErrorAction SilentlyContinue
    if ($null -eq $serverProcess) {
        Remove-Item -LiteralPath $statePath
        Write-Host 'El servidor ya estaba detenido.'
        exit 0
    }
    $rootMatch = $null -ne $serverProcess.CommandLine -and $serverProcess.CommandLine.IndexOf($projectRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0
    $commandMatch = $serverProcess.CommandLine -like '*npm.cmd run dev*'
    $creationMatch = $serverProcess.CreationDate.ToUniversalTime().ToString('o') -eq $state.createdAt
    if (-not ($rootMatch -and $commandMatch -and $creationMatch)) {
        throw 'La identidad del proceso no coincide con este proyecto. No se cerrara ningun proceso.'
    }
    $allProcesses = @(Get-CimInstance Win32_Process)
    $tree = [Collections.Generic.List[object]]::new()
    $tree.Add($serverProcess)
    for ($index = 0; $index -lt $tree.Count; $index++) {
        foreach ($child in $allProcesses) {
            if ([int]$child.ParentProcessId -eq [int]$tree[$index].ProcessId -and -not ($tree | Where-Object { $_.ProcessId -eq $child.ProcessId })) {
                $tree.Add($child)
            }
        }
    }
    for ($index = $tree.Count - 1; $index -ge 0; $index--) {
        $target = $tree[$index]
        $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($target.ProcessId)" -ErrorAction SilentlyContinue
        if ($null -ne $current -and $current.CreationDate -eq $target.CreationDate) {
            Stop-Process -Id ([int]$current.ProcessId) -Force -ErrorAction SilentlyContinue
        }
    }
    Remove-Item -LiteralPath $statePath
    Write-Host 'Impacto Movil detenido.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
