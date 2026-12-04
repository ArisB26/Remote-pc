#!/bin/bash
# Rimuove il servizio Remote PC su Linux. Si può rieseguire.
set -uo pipefail

# Cartella principale del progetto: due livelli sopra installazione/<sistema>.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVICE="remote-pc"

systemctl --user disable --now "$SERVICE.service" 2>/dev/null || true
rm -f "$HOME/.config/systemd/user/$SERVICE.service"
systemctl --user daemon-reload 2>/dev/null || true

echo "Remote PC è stato rimosso dall'avvio automatico."
echo "Per eliminare anche PIN e abbinamenti, cancella la cartella $ROOT."
