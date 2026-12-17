[CmdletBinding()]
param(
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$TaskName = "KlarySmartSyncWorker"
$Identity = "$env:USERDOMAIN\$env:USERNAME"
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Tâche $TaskName supprimée."
  exit 0
}

$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$Arguments = '/d /s /c ""' + $Npm + '" run sync:worker:watch"'
$Action = New-ScheduledTaskAction -Execute $env:ComSpec -Argument $Arguments -WorkingDirectory $ProjectRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $Identity
$Principal = New-ScheduledTaskPrincipal -UserId $Identity -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings -Description "Worker local KlarySmart : traite les opérations hors ligne en attente." -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Worker KlarySmart installé et démarré."
Write-Host "Vérifiez les journaux du worker et le statut de la tâche dans le Planificateur de tâches."
