$ErrorActionPreference = "Stop"

# Le script se trouve dans scripts/windows : deux niveaux au-dessus.
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $ProjectRoot "logs"
$SupervisorLog = Join-Path $LogDir "sync-supervisor.log"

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

function Remove-OldLogs {
    $files = @(Get-ChildItem -LiteralPath $LogDir -Filter "sync-worker-*.log" -File)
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

function Stop-WorkerProcessTree {
    if ($null -eq $script:WorkerProcess) { return }

    try {
        $script:WorkerProcess.Refresh()
        if (-not $script:WorkerProcess.HasExited) {
            # /T inclut le processus enfant créé par node --watch.
            $TaskKill = Join-Path $env:SystemRoot "System32\taskkill.exe"
            if (Test-Path -LiteralPath $TaskKill) {
                # Première tentative sans force pour laisser Node traiter son arrêt.
                Start-Process -FilePath $TaskKill -ArgumentList @(
                    "/PID", [string]$script:WorkerProcess.Id, "/T"
                ) -WindowStyle Hidden -Wait | Out-Null
                $script:WorkerProcess.WaitForExit(10000) | Out-Null
                $script:WorkerProcess.Refresh()

                # Si le worker ou un enfant reste actif, forcer l'arrêt de l'arbre.
                if (-not $script:WorkerProcess.HasExited) {
                    Start-Process -FilePath $TaskKill -ArgumentList @(
                        "/PID", [string]$script:WorkerProcess.Id, "/T", "/F"
                    ) -WindowStyle Hidden -Wait | Out-Null
                    $script:WorkerProcess.WaitForExit(10000) | Out-Null
                }
            } else {
                Stop-Process -Id $script:WorkerProcess.Id -Force -ErrorAction SilentlyContinue
                $script:WorkerProcess.WaitForExit(10000) | Out-Null
            }

            $script:WorkerProcess.Refresh()
            if (-not $script:WorkerProcess.HasExited) {
                throw "Le processus worker PID=$($script:WorkerProcess.Id) est toujours actif après la demande d'arrêt."
            }
        }
    }
    catch {
        Write-SupervisorLog "Avertissement pendant l'arrêt du worker : $($_.Exception.Message)"
        if ($null -ne $script:WorkerProcess) {
            try {
                $TaskKill = Join-Path $env:SystemRoot "System32\taskkill.exe"
                if (Test-Path -LiteralPath $TaskKill) {
                    Start-Process -FilePath $TaskKill -ArgumentList @(
                        "/PID", [string]$script:WorkerProcess.Id, "/T", "/F"
                    ) -WindowStyle Hidden -Wait | Out-Null
                } else {
                    Stop-Process -Id $script:WorkerProcess.Id -Force -ErrorAction SilentlyContinue
                }
                $script:WorkerProcess.WaitForExit(10000) | Out-Null
            }
            catch {
                Stop-Process -Id $script:WorkerProcess.Id -Force -ErrorAction SilentlyContinue
            }
        }
    }
    finally {
        if ($null -ne $script:WorkerProcess) {
            $script:WorkerProcess.Dispose()
            $script:WorkerProcess = $null
        }
    }
}

Write-SupervisorLog "Superviseur démarré. Projet=$ProjectRoot; Node=$Node"

# Un mutex nommé empêche deux superviseurs de lancer le même worker dans la session Windows.
$SupervisorMutex = [System.Threading.Mutex]::new($false, "Global\KlarySmart.SyncWorkerSupervisor")
$MutexAcquired = $false
$script:WorkerProcess = $null

try {
    try {
        $MutexAcquired = $SupervisorMutex.WaitOne(0)
    }
    catch [System.Threading.AbandonedMutexException] {
        $MutexAcquired = $true
        Write-SupervisorLog "Mutex abandonné récupéré."
    }

    if (-not $MutexAcquired) {
        Write-SupervisorLog "Un autre superviseur est déjà actif. Aucun second worker ne sera lancé."
        return
    }

    $RestartAttempt = 0
    try {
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

                $startParameters = @{
                    FilePath               = $Node
                    ArgumentList           = $NodeArguments
                    WorkingDirectory       = $ProjectRoot
                    WindowStyle            = "Hidden"
                    RedirectStandardOutput = $stdout
                    RedirectStandardError  = $stderr
                    PassThru               = $true
                }
                $script:WorkerProcess = Start-Process @startParameters

                $workerStartedAt = Get-Date
                Write-SupervisorLog "Worker lancé. PID=$($script:WorkerProcess.Id)"
                $script:WorkerProcess.WaitForExit()
                $script:WorkerProcess.Refresh()

                $exitCode = $script:WorkerProcess.ExitCode
                $runtimeSeconds = [int]((Get-Date) - $workerStartedAt).TotalSeconds
                Write-SupervisorLog "Worker arrêté. Code=$exitCode; durée=$($runtimeSeconds)s"

                $script:WorkerProcess.Dispose()
                $script:WorkerProcess = $null

                if ($runtimeSeconds -ge 300) {
                    $RestartAttempt = 0
                } else {
                    $RestartAttempt++
                }
                Write-SupervisorLog "Redémarrage du worker prévu."
            }
            catch {
                Write-SupervisorLog "ERREUR : $($_.Exception.Message)"
                Stop-WorkerProcessTree
                $RestartAttempt++
            }

            $exponent = [Math]::Min(5, [Math]::Max(0, $RestartAttempt - 1))
            $delaySeconds = [int][Math]::Min(300, 10 * [Math]::Pow(2, $exponent))
            Write-SupervisorLog "Nouvelle tentative dans $delaySeconds secondes (tentative $RestartAttempt)."
            Start-Sleep -Seconds $delaySeconds
        }
    }
    finally {
        Write-SupervisorLog "Arrêt du superviseur : nettoyage du worker."
        Stop-WorkerProcessTree
    }
}
finally {
    if ($MutexAcquired) {
        $SupervisorMutex.ReleaseMutex()
    }
    $SupervisorMutex.Dispose()
}
