[CmdletBinding()]
param(
    [Parameter(Mandatory)][uri]$PublicAppUrl,
    [string]$Output = (Join-Path $PSScriptRoot '../../release/Impacto-Movil-Windows-x64.exe'),
    [string]$Go = 'go'
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$outputFile = [IO.Path]::GetFullPath($Output)
if ($PublicAppUrl.Scheme -ne 'https' -or $PublicAppUrl.UserInfo -or
    $PublicAppUrl.PathAndQuery -ne '/' -or $PublicAppUrl.Fragment) {
    throw 'Indique el origen HTTPS de la aplicación publicada, sin ruta ni parámetros.'
}

# Leer únicamente las dos variables autorizadas para distribuir en clientes.
$config = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $project '.env.local')) {
    if ($line -match '^(VITE_SUPABASE_URL|VITE_SUPABASE_PUBLISHABLE_KEY)\s*=\s*(.+)$') {
        $config[$Matches[1]] = $Matches[2].Trim()
    }
}
if ($config.VITE_SUPABASE_URL -notmatch '^https://[a-z0-9]+\.supabase\.co/?$' -or
    $config.VITE_SUPABASE_PUBLISHABLE_KEY -notmatch '^sb_publishable_[A-Za-z0-9_-]+$') {
    throw 'Configure la URL de Supabase y una clave sb_publishable_ en .env.local.'
}

$stage = Join-Path ([IO.Path]::GetTempPath()) ('impacto-windows-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($stage)
$variables = @{
    VITE_SUPABASE_URL = $config.VITE_SUPABASE_URL
    VITE_SUPABASE_PUBLISHABLE_KEY = $config.VITE_SUPABASE_PUBLISHABLE_KEY
    VITE_IMPACTO_AUTH_REDIRECT_URL = $PublicAppUrl.GetLeftPart([UriPartial]::Authority)
    GOOS = 'windows'
    GOARCH = 'amd64'
    CGO_ENABLED = '0'
    GOTOOLCHAIN = 'local'
}
$revision = git -C $project rev-parse --short HEAD
if ($LASTEXITCODE -ne 0) { throw 'No se pudo identificar la revisión de Git.' }
$variables.IMPACTO_BUILD_ID = 'windows-' + $revision
$previous = @{}

try {
    foreach ($name in $variables.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $variables[$name], 'Process')
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'launcher.go') -Destination $stage
    Push-Location -LiteralPath $project
    try {
        npm.cmd run build -- --outDir (Join-Path $stage 'dist')
        if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación de la aplicación.' }
    } finally {
        Pop-Location
    }
    $goRoot = & $Go env GOROOT
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo encontrar la distribución de Go.' }
    Copy-Item -LiteralPath (Join-Path $goRoot 'LICENSE') -Destination (Join-Path $stage 'dist/licencia-go.txt')
    Push-Location -LiteralPath $stage
    try {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($outputFile))
        & $Go build -trimpath -ldflags '-s -w' -o $outputFile launcher.go
        if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación del ejecutable.' }
    } finally {
        Pop-Location
    }
    Get-FileHash -LiteralPath $outputFile -Algorithm SHA256
} finally {
    foreach ($name in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
    if ([IO.Path]::GetDirectoryName($resolvedStage) -eq $tempRoot -and
        [IO.Path]::GetFileName($resolvedStage) -match '^impacto-windows-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
