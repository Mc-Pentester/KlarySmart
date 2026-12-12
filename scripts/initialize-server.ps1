#requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$SkipDependencyInstall
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Stop-Setup([string]$Message) {
    throw "KlarySmart server initialization stopped: $Message"
}

function Invoke-Checked([string]$File, [string[]]$Arguments, [string]$Step) {
    Write-Host "`n==> $Step" -ForegroundColor Cyan
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) {
        Stop-Setup "$Step failed (exit code $LASTEXITCODE). No server was started."
    }
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $root
try {
    Write-Host "KlarySmart - Windows server initialization" -ForegroundColor Green
    Write-Host "Project: $root"

    $node = Get-Command node -ErrorAction SilentlyContinue
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $node -or -not $npm) { Stop-Setup "Node.js 22+ and npm are required." }

    $nodeVersion = (& node -p "process.versions.node").Trim()
    $nodeMajor = [int]($nodeVersion.Split(".")[0])
    if ($nodeMajor -lt 22) { Stop-Setup "Node.js 22+ is required; found $nodeVersion." }

    $envFile = Join-Path $root ".env"
    if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
        Stop-Setup ".env is missing. Copy .env.example to .env and configure it locally; never commit it."
    }
    & git check-ignore -q .env
    if ($LASTEXITCODE -ne 0) { Stop-Setup ".env is not ignored by Git. Refusing to continue." }

    $envLines = Get-Content -LiteralPath $envFile
    $required = @("DATABASE_URL", "DIRECT_URL", "AUTH_DATABASE_URL", "AUTH_ALLOWED_ORIGINS", "ONBOARDING_DATABASE_URL")
    $values = @{}
    foreach ($name in $required) {
        $line = $envLines | Where-Object { $_ -match "^\s*$([regex]::Escape($name))\s*=" } | Select-Object -First 1
        if (-not $line) { Stop-Setup "Required .env setting is missing: $name" }
        $value = ($line -replace "^\s*$([regex]::Escape($name))\s*=\s*", "").Trim()
        $value = $value.Trim('"').Trim("'")
        if ([string]::IsNullOrWhiteSpace($value)) { Stop-Setup "Required .env setting is empty: $name" }
        $values[$name] = $value
    }

    foreach ($name in @("DATABASE_URL", "DIRECT_URL", "AUTH_DATABASE_URL", "ONBOARDING_DATABASE_URL")) {
        if ($values[$name] -notmatch "^postgres(ql)?://") {
            Stop-Setup "$name must be a PostgreSQL connection URL."
        }
    }
    if ($values["AUTH_ALLOWED_ORIGINS"].Split(",").Where({ -not [string]::IsNullOrWhiteSpace($_) }).Count -eq 0) {
        Stop-Setup "AUTH_ALLOWED_ORIGINS must contain at least one exact origin."
    }

    if (-not $SkipDependencyInstall) {
        if (-not (Test-Path (Join-Path $root "node_modules")) -or -not (Test-Path (Join-Path $root "package-lock.json"))) {
            Invoke-Checked "npm" @("install", "--no-audit", "--no-fund") "Install project dependencies"
        }
    }

    if (-not (Test-Path (Join-Path $root "node_modules\.bin\prisma.cmd"))) {
        Stop-Setup "Prisma is not installed. Run npm install and retry."
    }

    Invoke-Checked "npm" @("run", "db:validate") "Validate Prisma schema"
    Invoke-Checked "npm" @("run", "db:generate") "Generate Prisma Client"
    Invoke-Checked "npm" @("run", "db:migrate:deploy") "Apply pending database migrations"

    Write-Host "`nInitialization completed successfully." -ForegroundColor Green
    Write-Host "Database migrations are applied and Prisma Client is generated."
    Write-Host "This script does not start Next.js and does not create or reset PostgreSQL databases."
    Write-Host "DBA role provisioning and least-privilege grants must be completed using docs/DEPLOYMENT.md before application access."
}
finally {
    Pop-Location
}
