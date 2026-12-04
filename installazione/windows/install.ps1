#Requires -Version 5.1
# Installa Remote PC: regola firewall e avvio automatico all'accesso. Si può rieseguire.
# I parametri servono solo allo script stesso, quando si riavvia come amministratore.
param(
  [string]$UserName = [Security.Principal.WindowsIdentity]::GetCurrent().Name,
  [string]$NodePath,
  [switch]$Elevated
)

$ErrorActionPreference = 'Stop'

# Cartella principale del progetto (questo script è in windows\).
# Cartella principale del progetto: due livelli sopra installazione\windows.
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

$port = 8790
$taskName = 'Remote PC'
$ruleName = 'RemotePC'
$serverPath = Join-Path $root 'programma\server.js'
# Percorso delle versioni precedenti, con server.js nella cartella principale.
$oldServerPath = Join-Path $root 'server.js'
$configPath = Join-Path $root 'data\config.json'
$system32 = Join-Path $env:SystemRoot 'System32'

function Test-Administrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Percorso reale di node.exe, anche quando nel PATH c'è solo un collegamento.
function Find-Node {
  $command = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $command) { throw 'Node.js non trovato: installalo da https://nodejs.org e riprova.' }
  $version = & $command.Source -p process.versions.node
  if ([version]$version -lt [version]'22.0.0') { throw "Serve Node.js 22 o successivo, qui c'è la $version." }
  & $command.Source -p process.execPath
}

function Get-ServerProcess {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match [regex]::Escape($serverPath) -or $_.CommandLine -match ([regex]::Escape($oldServerPath) + '"') }
}

function Get-PortListener {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
}

function Stop-Server {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  # Fermare l'attività chiude conhost.exe ma può lasciare attivo node.exe.
  Get-ServerProcess | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Wait-Process -Id $_.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
  }
  # Finché l'attività risulta in esecuzione, Windows ignora un nuovo avvio.
  for ($i = 0; $i -lt 10; $i++) {
    if ((Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State -ne 'Running') { return }
    Start-Sleep -Seconds 1
  }
}

function Assert-PortAvailable {
  foreach ($listener in Get-PortListener) {
    $owner = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    if ($listener.LocalAddress -in '127.0.0.1', '::1') {
      Write-Warning "Anche $owner usa la porta $port, solo all'interno del PC. Se uno dei due programmi smette di funzionare, la causa può essere questa."
    } else {
      throw "La porta $port è già usata da $owner. Chiudi quel programma e riprova."
    }
  }
}

function Set-FirewallRule {
  Remove-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
  New-NetFirewallRule -Name $ruleName -DisplayName 'Remote PC' -Direction Inbound -Action Allow `
    -Protocol TCP -LocalPort $port -Profile Private -RemoteAddress LocalSubnet | Out-Null
}

function Register-Server {
  $action = New-ScheduledTaskAction -Execute (Join-Path $system32 'conhost.exe') `
    -Argument "--headless `"$NodePath`" `"$serverPath`"" -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $UserName
  $principal = New-ScheduledTaskPrincipal -UserId $UserName -LogonType Interactive -RunLevel Limited
  # Se il server si ferma per un errore, Windows lo riavvia dopo un minuto (fino a 999 volte).
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Force | Out-Null
}

function Wait-Server {
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    $ids = @(Get-ServerProcess | ForEach-Object { $_.ProcessId })
    if (Get-PortListener | Where-Object { $_.OwningProcess -in $ids }) { return }
  }
  throw "Il server non si è avviato. Per vedere l'errore apri un terminale in $root ed esegui: node programma\server.js"
}

# Le regole di blocco vincono su quelle di consenso: vanno segnalate, non modificate.
function Show-BlockingRules {
  Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True -ErrorAction SilentlyContinue |
    Where-Object { "$($_.Profile)" -match 'Any|Private' } |
    ForEach-Object {
      $program = ($_ | Get-NetFirewallApplicationFilter).Program
      if ([Environment]::ExpandEnvironmentVariables($program) -eq $NodePath) {
        Write-Warning "La regola firewall «$($_.DisplayName)» blocca node.exe: il telefono non riuscirà a collegarsi finché è attiva. Vedi README.md."
      }
    }
}

function Show-Addresses {
  $found = $false
  foreach ($adapter in Get-NetAdapter -Physical | Where-Object Status -eq 'Up') {
    $addresses = Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object IPAddress -notlike '169.254.*'
    foreach ($address in $addresses) {
      $found = $true
      Write-Host "  Indirizzo: https://$($address.IPAddress):$port  ($($adapter.Name))" -ForegroundColor Green
    }
    $network = Get-NetConnectionProfile -InterfaceIndex $adapter.ifIndex -ErrorAction SilentlyContinue
    if ($network.NetworkCategory -eq 'Public') {
      Write-Warning "La rete «$($network.Name)» è impostata come pubblica: se è quella di casa, impostala come privata. Vedi README.md."
    }
  }
  if (-not $found) { Write-Warning 'Nessuna scheda di rete collegata: collega il PC alla rete di casa e riesegui lo script.' }
}

$exitCode = 0
try {
  if (-not $NodePath) { $NodePath = Find-Node }

  # Nome mostrato in alto nell'app: lo sceglie chi installa.
  if (-not $Elevated) { & $NodePath (Join-Path $root 'programma\lib\set-name.js') }

  if (-not (Test-Administrator)) {
    Write-Host 'Servono i permessi di amministratore: conferma nella finestra di Windows.'
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -UserName `"$UserName`" -NodePath `"$NodePath`" -Elevated"
    Start-Process (Join-Path $system32 'WindowsPowerShell\v1.0\powershell.exe') -Verb RunAs -ArgumentList $arguments
    exit 0
  }

  Stop-Server
  Assert-PortAvailable
  Set-FirewallRule
  Register-Server
  Start-ScheduledTask -TaskName $taskName
  Wait-Server

  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  Write-Host ''
  Write-Host 'Remote PC è attivo. Dal telefono, sulla stessa rete Wi-Fi, apri:'
  Show-Addresses
  Write-Host "  PIN: $($config.pin)" -ForegroundColor Green
  if ($config.pin -eq '0000') { Write-Host "  ATTENZIONE: PIN predefinito 0000. Cambialo subito dall'app (Cambia PIN)." -ForegroundColor Yellow }
  elseif ($config.pin.Length -lt 6) { Write-Host '  Consiglio: un PIN di almeno 6 cifre è molto più difficile da indovinare.' -ForegroundColor Yellow }
  Write-Host '  Al primo accesso il browser avvisa che il certificato non è attendibile: è normale (vedi README).'
  Write-Host ''
  Show-BlockingRules
} catch {
  Write-Host "Installazione non riuscita. $($_.Exception.Message)" -ForegroundColor Red
  $exitCode = 1
}

if ($Elevated) { Read-Host 'Premi Invio per chiudere' | Out-Null }
exit $exitCode
