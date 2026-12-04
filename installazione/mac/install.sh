#!/bin/bash
# Installa Remote PC su macOS: avvio automatico all'accesso (LaunchAgent). Si può rieseguire.
set -euo pipefail

# Cartella principale del progetto: due livelli sopra installazione/<sistema>.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.remotepc.server"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PORT="${PC_REMOTE_PORT:-8790}"

NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  echo "Node.js non trovato: installalo da https://nodejs.org e riprova." >&2
  exit 1
fi
NODE="$("$NODE" -p process.execPath)"
if ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>=22?0:1)'; then
  echo "Serve Node.js 22 o successivo, qui c'è la $("$NODE" -v)." >&2
  exit 1
fi

# Nome mostrato in alto nell'app: lo sceglie chi installa.
"$NODE" "$ROOT/programma/lib/set-name.js"

mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/data"

# Ferma l'eventuale versione già attiva.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$ROOT/programma/server.js</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$ROOT/data/server.log</string>
  <key>StandardErrorPath</key><string>$ROOT/data/server.log</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$(id -u)" "$PLIST"

# Attende che il server risponda.
for _ in $(seq 1 15); do
  sleep 1
  if [ -f "$ROOT/data/codice-recupero.txt" ] && nc -z 127.0.0.1 "$PORT" 2>/dev/null; then
    echo
    echo "Remote PC è attivo."
    echo
    cat "$ROOT/data/codice-recupero.txt"
    echo
    PIN="$("$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pin)' "$ROOT/data/config.json")"
    echo "PIN: $PIN"
    if [ "$PIN" = "0000" ]; then echo "ATTENZIONE: PIN predefinito 0000. Cambialo subito dall'app (Cambia PIN)."; elif [ "${#PIN}" -lt 6 ]; then echo "Consiglio: un PIN di almeno 6 cifre è molto più difficile da indovinare."; fi
    echo
    echo "IMPORTANTE: per i tasti e la tastiera, consenti «node» in"
    echo "Impostazioni di Sistema → Privacy e sicurezza → Accessibilità."
    echo "Si apre ora la pagina giusta: se «node» non c'è, aggiungilo con + ($NODE)."
    open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" 2>/dev/null || true
    echo
    echo "Al primo accesso il browser avvisa che il certificato non è attendibile: è normale (vedi README)."
    exit 0
  fi
done

echo "Il server non si è avviato. Guarda $ROOT/data/server.log oppure esegui: node \"$ROOT/programma/server.js\"" >&2
exit 1
