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
$secondMutex = [System.Threading.Mutex]::new($false, $mutexName)
$firstAcquired = $false
$secondAcquired = $false

try {
    $firstAcquired = $firstMutex.WaitOne(0)
    $secondAcquired = $secondMutex.WaitOne(0)
    if (-not $firstAcquired) { throw "Le premier superviseur n'a pas pu acquérir le mutex." }
    if ($secondAcquired) { throw "Un deuxième superviseur a acquis le mutex : verrouillage inefficace." }

    $firstMutex.ReleaseMutex()
    $firstAcquired = $false
    $secondAcquired = $secondMutex.WaitOne(0)
    if (-not $secondAcquired) { throw "Le mutex n'a pas été libéré correctement." }
    Write-Host "OK - exclusion mutuelle et libération du verrou"
}
finally {
    if ($firstAcquired) { $firstMutex.ReleaseMutex() }
    if ($secondAcquired) { $secondMutex.ReleaseMutex() }
    $firstMutex.Dispose()
    $secondMutex.Dispose()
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
