#Requires -Version 5.1
# Rimuove l'avvio automatico e la regola firewall di Remote PC. Si può rieseguire.
param([switch]$Elevated)

$ErrorActionPreference = 'Stop'

$taskName = 'Remote PC'
$ruleName = 'RemotePC'
# Cartella principale del progetto: due livelli sopra installazione\windows.
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$serverPath = Join-Path $root 'programma\server.js'
# Percorso delle versioni precedenti, con server.js nella cartella principale.
$oldServerPath = Join-Path $root 'server.js'

$exitCode = 0
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $isAdministrator = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdministrator) {
    Write-Host 'Servono i permessi di amministratore: conferma nella finestra di Windows.'
    Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Verb RunAs `
      -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Elevated"
    exit 0
  }

  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $taskName
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  }

  # Fermare l'attività chiude conhost.exe ma può lasciare attivo node.exe.
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match [regex]::Escape($serverPath) -or $_.CommandLine -match ([regex]::Escape($oldServerPath) + '"') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  if (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -Name $ruleName
  }

  Write-Host 'Remote PC è stato rimosso dall''avvio automatico e dal firewall.' -ForegroundColor Green
  Write-Host "Per eliminare anche PIN e abbinamenti, cancella la cartella $root."
} catch {
  Write-Host "Rimozione non riuscita. $($_.Exception.Message)" -ForegroundColor Red
  $exitCode = 1
}

if ($Elevated) { Read-Host 'Premi Invio per chiudere' | Out-Null }
exit $exitCode
