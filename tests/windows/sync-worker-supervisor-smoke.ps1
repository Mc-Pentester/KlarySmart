$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$supervisorPath = Join-Path $repoRoot "scripts\windows\run-sync-worker-supervisor.ps1"

$tokens = $null
$parseErrors = $null
[System.Management.Automation.Language.Parser]::ParseFile($supervisorPath, [ref]$tokens, [ref]$parseErrors) | Out-Null
if ($parseErrors.Count -gt 0) {
    $details = $parseErrors | ForEach-Object { $_.Message }
    throw "Erreur de syntaxe PowerShell : $($details -join '; ')"
}
Write-Host "OK - syntaxe PowerShell"

$mutexName = "Global\KlarySmart.SyncWorkerSupervisor"
$firstMutex = [System.Threading.Mutex]::new($false, $mutexName)
$firstAcquired = $false
$mutexProbe = '$probe = [System.Threading.Mutex]::new($false, "Global\KlarySmart.SyncWorkerSupervisor"); try { if ($probe.WaitOne(0)) { "ACQUIRED"; $probe.ReleaseMutex() } else { "BLOCKED" } } finally { $probe.Dispose() }'
$powerShell = Join-Path $PSHOME "pwsh.exe"

try {
    $firstAcquired = $firstMutex.WaitOne(0)
    if (-not $firstAcquired) { throw "Le premier superviseur n'a pas pu acquérir le mutex." }

    $secondResult = & $powerShell -NoProfile -Command $mutexProbe
    if ($secondResult -notcontains "BLOCKED") {
        throw "Un deuxième processus a acquis le mutex alors que le premier le détenait."
    }

    $firstMutex.ReleaseMutex()
    $firstAcquired = $false
    $secondResult = & $powerShell -NoProfile -Command $mutexProbe
    if ($secondResult -notcontains "ACQUIRED") {
        throw "Le mutex n'a pas été libéré correctement."
    }

    Write-Host "OK - exclusion mutuelle entre processus et libération du verrou"
}
finally {
    if ($firstAcquired) { $firstMutex.ReleaseMutex() }
    $firstMutex.Dispose()
}

$child = Start-Process -FilePath $env:ComSpec -ArgumentList @("/c", "ping -n 30 127.0.0.1 > nul") -WindowStyle Hidden -PassThru
try {
    Start-Sleep -Milliseconds 500
    $taskKill = Join-Path $env:SystemRoot "System32\taskkill.exe"
    Start-Process -FilePath $taskKill -ArgumentList @("/PID", [string]$child.Id, "/T") -WindowStyle Hidden -Wait | Out-Null

    if (-not $child.WaitForExit(5000)) {
        Start-Process -FilePath $taskKill -ArgumentList @("/PID", [string]$child.Id, "/T", "/F") -WindowStyle Hidden -Wait | Out-Null
        $child.WaitForExit(5000) | Out-Null
    }

    $child.Refresh()
    if (-not $child.HasExited) { throw "Le processus de test n'a pas été arrêté par taskkill." }
    Write-Host "OK - arrêt du processus Windows et recours au mode forcé"
}
finally {
    $child.Refresh()
    if (-not $child.HasExited) {
        Start-Process -FilePath (Join-Path $env:SystemRoot "System32\taskkill.exe") -ArgumentList @("/PID", [string]$child.Id, "/T", "/F") -WindowStyle Hidden -Wait | Out-Null
    }
    $child.Dispose()
}
