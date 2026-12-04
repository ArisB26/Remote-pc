#!/bin/bash
# Installa Remote PC su Linux: servizio utente systemd avviato all'accesso. Si può rieseguire.
set -euo pipefail

# Cartella principale del progetto: due livelli sopra installazione/<sistema>.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVICE="remote-pc"
UNIT_DIR="$HOME/.config/systemd/user"
PORT="${PC_REMOTE_PORT:-8790}"

NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  echo "Node.js non trovato: installalo (https://nodejs.org o il gestore pacchetti) e riprova." >&2
  exit 1
fi
NODE="$("$NODE" -p process.execPath)"
if ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>=22?0:1)'; then
  echo "Serve Node.js 22 o successivo, qui c'è la $("$NODE" -v)." >&2
  exit 1
fi

if ! command -v xdotool >/dev/null; then
  echo "ATTENZIONE: xdotool non è installato: senza, tasti e tastiera non funzionano."
  echo "  Debian/Ubuntu: sudo apt install xdotool    Fedora: sudo dnf install xdotool    Arch: sudo pacman -S xdotool"
fi
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
  echo "ATTENZIONE: stai usando Wayland. Tasti e tastiera funzionano solo in una sessione X11"
  echo "  (alla schermata di accesso scegli ad esempio «Ubuntu su Xorg»)."
fi

# Nome mostrato in alto nell'app: lo sceglie chi installa.
"$NODE" "$ROOT/programma/lib/set-name.js"

mkdir -p "$UNIT_DIR" "$ROOT/data"

cat > "$UNIT_DIR/$SERVICE.service" <<EOF
[Unit]
Description=Remote PC
After=graphical-session.target

[Service]
ExecStart=$NODE $ROOT/programma/server.js
WorkingDirectory=$ROOT
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF

# Il servizio ha bisogno dello schermo della sessione per inviare i tasti.
systemctl --user import-environment DISPLAY XAUTHORITY XDG_SESSION_TYPE 2>/dev/null || true
systemctl --user daemon-reload
systemctl --user enable "$SERVICE.service" >/dev/null
systemctl --user restart "$SERVICE.service"

# Firewall: se ufw è attivo, apre la porta solo alla rete locale.
if command -v ufw >/dev/null && sudo -n true 2>/dev/null && sudo ufw status | grep -q "Status: active"; then
  for net in 192.168.0.0/16 10.0.0.0/8 172.16.0.0/12; do sudo ufw allow from "$net" to any port "$PORT" proto tcp >/dev/null; done
elif command -v ufw >/dev/null; then
  echo "Se il firewall ufw è attivo, apri la porta alla rete di casa con:"
  echo "  sudo ufw allow from 192.168.0.0/16 to any port $PORT proto tcp"
fi

for _ in $(seq 1 15); do
  sleep 1
  if [ -f "$ROOT/data/codice-recupero.txt" ] && (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    echo
    echo "Remote PC è attivo."
    echo
    cat "$ROOT/data/codice-recupero.txt"
    echo
    PIN="$("$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pin)' "$ROOT/data/config.json")"
    echo "PIN: $PIN"
    if [ "$PIN" = "0000" ]; then echo "ATTENZIONE: PIN predefinito 0000. Cambialo subito dall'app (Cambia PIN)."; elif [ "${#PIN}" -lt 6 ]; then echo "Consiglio: un PIN di almeno 6 cifre è molto più difficile da indovinare."; fi
    echo
    echo "Al primo accesso il browser avvisa che il certificato non è attendibile: è normale (vedi README)."
    exit 0
  fi
done

echo "Il server non si è avviato. Guarda: journalctl --user -u $SERVICE -e" >&2
exit 1
