$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
docker compose version
if ($LASTEXITCODE) { throw 'Docker Compose v2 is required.' }
docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE) { throw 'Start Docker Desktop and try again.' }
function New-TeamFlowSecret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}
if (!(Test-Path -LiteralPath .env)) {
    $password = New-TeamFlowSecret
    $secret = New-TeamFlowSecret
    $settings = (Get-Content -Raw .env.example).Replace('teamflow_dev', $password).Replace('replace-with-a-long-random-access-secret',$secret).Replace('NODE_ENV=development','NODE_ENV=production')
    $stream = [IO.File]::Open((Join-Path (Get-Location) '.env'), 'CreateNew', 'Write')
    try {
        $data = [Text.Encoding]::UTF8.GetBytes("POSTGRES_PASSWORD=$password`n$settings")
        $stream.Write($data,0,$data.Length)
    } finally { $stream.Dispose() }
} else { Write-Host 'Keeping existing .env and database settings.' }
docker compose config --quiet
if ($LASTEXITCODE) { throw 'Check .env and docker-compose.yml.' }
foreach ($port in 3000,4000) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        Write-Warning "Port $port is in use. Check whether TeamFlow is already running."
    }
}
Write-Host 'Start with docker compose up --build -d'
