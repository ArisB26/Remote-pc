# Remote PC

Controlla il tuo computer dal telefono, sulla rete di casa: tasti (Esc, Invio, frecce, volume, Copia/Incolla, Spazio), una tastiera a schermo intero per scrivere sul computer, un touchpad per muovere il mouse con click sinistro e destro, un tastierino numerico, chiudi la finestra attiva, blocca o spegni il computer.

Funziona su **Windows**, **macOS** e **Linux**. La connessione è in **HTTPS**.

Ogni installazione funziona **solo sul computer dove viene installata**: il telefono si collega all'indirizzo di quel computer nella rete locale. Nessun server esterno, nessun account.

> ## ⚠️ PIN predefinito: `0000`
>
> Alla prima installazione il PIN è **`0000`**. Chiunque sia sulla tua stessa rete Wi‑Fi e conosca questo progetto può provarlo, quindi **cambialo subito** (vedi [Cambiare il PIN](#cambiare-il-pin)).

## Requisiti

- [Node.js](https://nodejs.org) 24.2 o successivo
- Telefono e computer sulla stessa rete (Wi‑Fi o cavo sullo stesso router)
- **Linux**: sessione X11 e `xdotool` (vedi sotto)

## Scaricare il progetto

Pulsante **Code → Download ZIP** e poi estrai, oppure:

```bash
git clone https://github.com/ArisB26/Remote-pc.git
```

Ci sono tre cartelle di installazione, una per sistema: `windows`, `mac`, `linux`. Il resto del progetto è uguale per tutti.

## Installazione su Windows

Apri PowerShell nella cartella `windows` del progetto ed esegui:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Conferma la richiesta di amministratore. Lo script mostra l'indirizzo da aprire sul telefono e il PIN. Remote PC parte da solo a ogni accesso a Windows.

> `-ExecutionPolicy Bypass` serve perché Windows di solito blocca gli script `.ps1`; vale solo per quel comando.

## Installazione su macOS

Apri il Terminale nella cartella `mac` del progetto ed esegui:

```bash
bash install.sh
```

Poi consenti **node** in **Impostazioni di Sistema → Privacy e sicurezza → Accessibilità** (lo script apre la pagina giusta; se `node` non compare, aggiungilo con **+**). Senza questo permesso tasti e tastiera non funzionano. Se macOS chiede di consentire connessioni in entrata a `node`, scegli **Consenti**.

Remote PC parte da solo a ogni accesso (LaunchAgent). Su Mac **Chiudi finestra** invia Cmd+W e **Copia/Incolla** usano Cmd+C / Cmd+V.

## Installazione su Linux

1. Installa `xdotool` (serve per tasti e tastiera):

   ```bash
   sudo apt install xdotool      # Debian / Ubuntu / Mint
   sudo dnf install xdotool      # Fedora
   sudo pacman -S xdotool        # Arch
   ```

2. Apri un terminale nella cartella `linux` del progetto ed esegui:

   ```bash
   bash install.sh
   ```

Remote PC parte da solo a ogni accesso (servizio utente systemd).

- **Wayland**: `xdotool` non funziona su Wayland. Alla schermata di accesso scegli una sessione X11 (es. «Ubuntu su Xorg»). Blocca, Spegni e Volume funzionano comunque.
- **Firewall**: se usi `ufw`, apri la porta alla rete di casa: `sudo ufw allow from 192.168.0.0/16 to any port 8790 proto tcp`.

## Cambiare il PIN

1. Apri il file `data/config.json` nella cartella principale del progetto con un editor di testo (Blocco note, TextEdit, gedit…).
2. Cambia il valore di `"pin"`. Deve avere **da 4 a 8 cifre** e stare **tra virgolette**:

   ```json
   "pin": "4821",
   ```

   Non toccare `tokenHashes`.

3. Salva e **riavvia Remote PC** rieseguendo lo script di installazione del tuo sistema (il PIN viene letto solo all'avvio):
   - Windows: `powershell -ExecutionPolicy Bypass -File .\install.ps1` (cartella `windows`)
   - macOS: `bash install.sh` (cartella `mac`)
   - Linux: `bash install.sh` (cartella `linux`)
4. Sul telefono chiudi del tutto l'app e riaprila, poi inserisci il nuovo PIN.

## Nome in alto nell'app

Durante l'installazione lo script chiede il **nome da mostrare in alto** nell'app (es. «PC di Mario»). Se premi solo Invio, compare il nome del computer. Per cambiarlo, rilancia lo script di installazione e scrivi il nuovo nome, oppure modifica `"name"` in `data/config.json` e riavvia Remote PC.

## Codice di recupero e indirizzo

Nel file `data/codice-recupero.txt`, visibile solo sul computer, trovi:

- un **codice di recupero** di 8 cifre da usare al posto del PIN se lo dimentichi. Vale una sola volta: dopo l'uso ne viene creato uno nuovo;
- l'**indirizzo** da scrivere nel browser del telefono (es. `https://192.168.1.23:8790`), aggiornato automaticamente se l'IP del computer cambia (VPN e schede virtuali sono escluse);
- in fondo, i comandi per riavviare Remote PC sul tuo sistema.

## Sul telefono

1. Apri l'indirizzo, compreso `https://` e `:8790`. Se scrivi `http://` vieni portato su `https://` da solo.
2. **Avviso del browser**: il certificato HTTPS è creato dal tuo computer, quindi la prima volta il browser dice che la connessione «non è privata». È normale: tocca **Avanzate → Procedi** (Chrome) o **Mostra dettagli → visita questo sito web** (Safari). La connessione è comunque cifrata.
3. Inserisci il PIN.
4. **Aggiungi alla schermata Home** per usarlo come un'app: iPhone (Safari) Condividi → Aggiungi alla schermata Home; Android (Chrome) menu ⋮ → Aggiungi a schermata Home.

Per togliere l'avviso del tutto (facoltativo, consigliato su iPhone se l'app dalla Home non si apre), installa il certificato del tuo computer sul telefono: apri `https://IP-DEL-COMPUTER:8790/certificato.crt`, poi
- **iPhone**: Impostazioni → Profilo scaricato → Installa; poi Impostazioni → Generali → Info → Impostazioni certificati attendibili → attiva «Remote PC»;
- **Android**: Impostazioni → Sicurezza → Crittografia e credenziali → Installa un certificato → Certificato CA.

Il certificato viene rifatto se cambia l'indirizzo del computer: in quel caso va reinstallato.

Quando esci dall'app (Home, cambio app, schermo spento) o premi **Esci** in alto, il PIN viene richiesto di nuovo. In alto nei comandi ci sono tre schermate, che si aprono senza dover rimettere il PIN:

- **Tastiera**: un campo a schermo intero; ogni lettera arriva subito sulla finestra attiva. **← Esci dalla tastiera** riporta ai comandi.
- **Mouse**: trascina il dito nel riquadro per spostare il cursore; sopra ci sono **Click sinistro** e **Click destro**; con due dita scorri le pagine.
- **Numeri**: tastierino 1–9 e 0, virgola, punto, ⌫ e Invio.

Dopo 5 PIN sbagliati l'accesso si blocca per 15 minuti (riavviare Remote PC azzera il blocco).

## Il telefono non raggiunge il computer

1. **Indirizzo completo**: `https://IP-DEL-COMPUTER:8790`.
2. **Stessa rete**: niente dati mobili né rete ospiti.
3. **VPN**: se è attiva (es. Proton VPN), abilita «Consenti connessioni LAN» o disattivala.
4. **Windows**: Impostazioni → Rete e Internet → la tua rete → *Tipo di profilo di rete* → **Privata**.
5. **Firewall**: su Mac consenti `node`; su Linux apri la porta 8790 (vedi sopra).
6. **Remote PC acceso?** Sul computer apri `https://localhost:8790`. Se non si apre, rilancia lo script di installazione.
7. **Indirizzo cambiato**: controlla `data/codice-recupero.txt`. Per evitarlo, riserva l'IP del computer nel router (prenotazione DHCP).

## Sicurezza

- Risponde solo a indirizzi della rete locale; le richieste da internet vengono rifiutate.
- Connessione HTTPS con certificato creato sul tuo computer (`data/cert.pem`, chiave in `data/key.pem`).
- Non aprire la porta 8790 sul router. Per usarlo fuori casa usa una VPN tra i tuoi dispositivi (es. Tailscale).
- Hai perso un telefono abbinato? Cambia il PIN e svuota `tokenHashes` in `data/config.json` (`"tokenHashes": []`), poi riavvia: tutti i telefoni dovranno inserire di nuovo il PIN.
- La cartella `data/` contiene PIN, abbinamenti e chiave HTTPS: non condividerla e non caricarla su GitHub (è già in `.gitignore`).

## Disinstallazione

- Windows (cartella `windows`): `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- macOS (cartella `mac`): `bash uninstall.sh`
- Linux (cartella `linux`): `bash uninstall.sh`

Poi puoi cancellare la cartella del progetto.

## Sviluppo

```bash
npm test
```

Con `PC_REMOTE_DRY_RUN=1` i comandi vengono solo stampati, non eseguiti. `PC_REMOTE_PLATFORM` (`win32`, `darwin`, `linux`) simula un altro sistema, `PC_REMOTE_PORT` cambia la porta.
