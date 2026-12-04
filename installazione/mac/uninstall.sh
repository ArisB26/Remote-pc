#!/bin/bash
# Rimuove l'avvio automatico di Remote PC su macOS. Si può rieseguire.
set -uo pipefail

# Cartella principale del progetto: due livelli sopra installazione/<sistema>.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.remotepc.server"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$PLIST"

echo "Remote PC è stato rimosso dall'avvio automatico."
echo "Per eliminare anche PIN e abbinamenti, cancella la cartella $ROOT."
echo "Puoi togliere «node» da Impostazioni di Sistema → Privacy e sicurezza → Accessibilità."
