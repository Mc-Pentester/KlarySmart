$ErrorActionPreference = "Stop"

# Le script se trouve dans scripts/windows : deux niveaux au-dessus.
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $ProjectRoot "logs"
$SupervisorLog = Join-Path $LogDir "sync-supervisor.log"

# Détection de Node.js dans le PATH.
$NodeCommand = Get-Command "node.exe" -CommandType Application -ErrorAction Stop
$Node = $NodeCommand.Source

$NodeArguments = @(
    "--env-file-if-exists=.env"
    "--env-file-if-exists=.env.local"
    "--import"
    "tsx"
    "scripts/run-sync-worker.ts"
    "--watch"
)

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-SupervisorLog([string]$Message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message"
    Add-Content -LiteralPath $SupervisorLog -Value $line -Encoding UTF8
}

# Conserve les 20 sessions les plus récentes (sortie + erreurs).
function Remove-OldLogs {
    $files = @(
        Get-ChildItem -LiteralPath $LogDir -Filter "sync-worker-*.log" -File
    )

    $sessions = @(
        $files |
            ForEach-Object {
                if ($_.BaseName -match '^sync-worker-(\d{8}-\d{6}-\d{3})(-error)?$') {
                    $Matches[1]
                }
            } |
            Sort-Object -Unique -Descending
    )

    if ($sessions.Count -gt 20) {
        $oldSessions = $sessions | Select-Object -Skip 20

        foreach ($session in $oldSessions) {
            Get-ChildItem -LiteralPath $LogDir -Filter "sync-worker-$session*.log" -File |
                Remove-Item -Force
        }
    }
}

Write-SupervisorLog "Superviseur démarré. Projet=$ProjectRoot; Node=$Node"

$RestartAttempt = 0

while ($true) {
    try {
        if (!(Test-Path -LiteralPath $Node)) {
            throw "Exécutable Node.js introuvable : $Node"
        }

        $stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
        $stdout = Join-Path $LogDir "sync-worker-$stamp.log"
        $stderr = Join-Path $LogDir "sync-worker-$stamp-error.log"

        Remove-OldLogs
        Write-SupervisorLog "Démarrage du worker."

        $process = Start-Process `
            -FilePath $Node `
            -ArgumentList $NodeArguments `
            -WorkingDirectory $ProjectRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $stdout `
            -RedirectStandardError $stderr `
            -PassThru

        $workerStartedAt = Get-Date
        Write-SupervisorLog "Worker lancé. PID=$($process.Id)"

        $process.WaitForExit()
        $process.Refresh()

        $exitCode = $process.ExitCode
        $runtimeSeconds = [int]((Get-Date) - $workerStartedAt).TotalSeconds

        Write-SupervisorLog "Worker arrêté. Code=$exitCode; durée=${runtimeSeconds}s"

        if ($runtimeSeconds -ge 300) {
            $RestartAttempt = 0
        } else {
            $RestartAttempt++
        }

        Write-SupervisorLog "Redémarrage du worker prévu."
    }
    catch {
        Write-SupervisorLog "ERREUR : $($_.Exception.Message)"
        $RestartAttempt++
    }

    $exponent = [Math]::Min(5, [Math]::Max(0, $RestartAttempt - 1))
    $delaySeconds = [int][Math]::Min(300, 10 * [Math]::Pow(2, $exponent))

    Write-SupervisorLog "Nouvelle tentative dans $delaySeconds secondes (tentative $RestartAttempt)."
    Start-Sleep -Seconds $delaySeconds
}
