# Remote PC

Controlla il tuo computer dal telefono, sulla rete di casa: tasti (Esc, Invio, frecce, volume, Taglia/Copia/Incolla, Seleziona tutto, Annulla/Ripeti, Canc, Spazio, tasto Windows), una tastiera a schermo intero per scrivere sul computer, un touchpad per muovere il mouse con click sinistro e destro, un tastierino numerico, chiudi la finestra attiva, blocca o spegni il computer.

Funziona su **Windows**, **macOS** e **Linux**. La connessione è in **HTTPS**.

Ogni installazione funziona **solo sul computer dove viene installata**: il telefono si collega all'indirizzo di quel computer nella rete locale. Nessun server esterno, nessun account.

> ## 🔑 Il PIN
>
> Alla prima installazione viene creato un **PIN casuale di 6 cifre**, mostrato alla fine dello script di installazione. Puoi cambiarlo dall'app (vedi [Cambiare il PIN](#cambiare-il-pin)).
>
> Le installazioni fatte prima di questa versione mantengono il loro PIN. Se è ancora **`0000`**, cambialo subito: chiunque sia sulla tua rete e conosca questo progetto può provarlo.

## 🚀 Inizia qui

1. [Scarica il progetto](#scaricare-il-progetto)
2. Installa sul tuo sistema: **[Windows](#installazione-su-windows)** · **[macOS](#installazione-su-macos)** · **[Linux](#installazione-su-linux)**
3. [Apri l'app sul telefono](#sul-telefono)

## Requisiti

- [Node.js](https://nodejs.org) 22 o successivo (scarica la versione «LTS» dal sito)
- Telefono e computer sulla stessa rete (Wi‑Fi o cavo sullo stesso router)
- **Linux**: sessione X11 e `xdotool` (vedi sotto)

## Come è fatto il progetto

```
Remote-pc/                  ← la cartella del progetto
├── README.md               ← questa guida
├── installazione/          ← gli script da lanciare, uno per sistema
│   ├── windows/            ← install.ps1, uninstall.ps1
│   ├── mac/                ← install.sh, uninstall.sh
│   └── linux/              ← install.sh, uninstall.sh
├── programma/              ← il programma vero e proprio (non serve aprirlo)
├── test/                   ← prove automatiche, per chi sviluppa
└── data/                   ← creata alla prima installazione: PIN, abbinamenti, certificati
```

In ogni comando di questa guida trovi **📍 Dove**: la cartella in cui deve trovarsi il terminale. Gli esempi usano la cartella del progetto scaricata nella cartella utente (`C:\Users\TuoNome\Remote-pc` su Windows, `~/Remote-pc` su Mac e Linux). Se l'hai messa altrove, cambia il percorso nel comando `cd`.

## Scaricare il progetto

Pulsante **Code → Download ZIP**, poi estrai e rinomina la cartella in `Remote-pc` (lo ZIP la chiama `Remote-pc-main`). Oppure, con git:

📍 Dove: la tua cartella utente (è quella in cui si apre il terminale)

```bash
git clone https://github.com/ArisB26/Remote-pc.git
```

**Aggiornare a una nuova versione**: 📍 Dove: la cartella del progetto

```bash
cd ~/Remote-pc
git pull
```

Poi rilancia lo script di installazione del tuo sistema. La cartella `data` (PIN e abbinamenti) resta com'è.

> **Avevi una versione con le cartelle `windows`, `mac`, `linux` fuori da `installazione`?** Dopo l'aggiornamento lancia lo script dalla nuova cartella `installazione` come spiegato sotto: il vecchio avvio automatico viene sostituito da solo.

## Installazione su Windows

📍 Dove: `Remote-pc\installazione\windows`

Apri **PowerShell** (Start → scrivi `powershell` → Invio) ed esegui:

```powershell
cd $HOME\Remote-pc\installazione\windows
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Conferma la richiesta di amministratore. Lo script mostra l'indirizzo da aprire sul telefono e il PIN. Remote PC parte da solo a ogni accesso a Windows.

> `-ExecutionPolicy Bypass` serve perché Windows di solito blocca gli script `.ps1`; vale solo per quel comando.
>
> Se la riga del terminale non comincia con `PS`, hai aperto il Prompt dei comandi e non PowerShell: i comandi non funzionano.

## Installazione su macOS

📍 Dove: `Remote-pc/installazione/mac`

Apri il **Terminale** (Launchpad → Altro → Terminale) ed esegui:

```bash
cd ~/Remote-pc/installazione/mac
bash install.sh
```

Poi consenti **node** in **Impostazioni di Sistema → Privacy e sicurezza → Accessibilità** (lo script apre la pagina giusta; se `node` non compare, aggiungilo con **+**). Senza questo permesso tasti e tastiera non funzionano. Se macOS chiede di consentire connessioni in entrata a `node`, scegli **Consenti**.

Remote PC parte da solo a ogni accesso (LaunchAgent). Su Mac **Chiudi finestra** invia Cmd+W, le scorciatoie con Ctrl usano Cmd (Copia, Incolla, Taglia, Seleziona tutto, Annulla), **Ripeti** è Cmd+Maiusc+Z e il tasto del sistema apre **Spotlight**.

## Installazione su Linux

1. Installa `xdotool` (serve per tasti e tastiera). 📍 Dove: qualsiasi cartella

   ```bash
   sudo apt install xdotool      # Debian / Ubuntu / Mint
   sudo dnf install xdotool      # Fedora
   sudo pacman -S xdotool        # Arch
   ```

2. Lancia l'installazione. 📍 Dove: `Remote-pc/installazione/linux`

   ```bash
   cd ~/Remote-pc/installazione/linux
   bash install.sh
   ```

Remote PC parte da solo a ogni accesso (servizio utente systemd).

- **Wayland**: `xdotool` non funziona su Wayland. Alla schermata di accesso scegli una sessione X11 (es. «Ubuntu su Xorg»). Blocca, Spegni e Volume funzionano comunque. Se il computer usa Wayland, l'app lo dice appena ti colleghi.
- **Firewall**: se usi `ufw`, apri la porta alla rete di casa (📍 Dove: qualsiasi cartella): `sudo ufw allow from 192.168.0.0/16 to any port 8790 proto tcp`.

## Cambiare il PIN

**Dall'app** (consigliato): in fondo ai comandi tocca **Cambia PIN**, inserisci il PIN attuale e due volte quello nuovo. Il PIN ha **da 1 a 8 cifre**; con 6 o più è molto più difficile da indovinare. Dopo il cambio **tutti i telefoni** devono inserire il nuovo PIN. Non serve riavviare nulla.

**Dal computer**, se non hai un telefono abbinato:

1. Apri il file `Remote-pc/data/config.json` con un editor di testo (Blocco note, TextEdit, gedit…).
2. Cambia il valore di `"pin"`. Deve avere **da 1 a 8 cifre** e stare **tra virgolette**:

   ```json
   "pin": "482193",
   ```

   Non toccare `tokens`.

3. Salva e [riavvia Remote PC](#riavviare-remote-pc): il PIN modificato nel file viene letto solo all'avvio.
4. Sul telefono chiudi del tutto l'app e riaprila, poi inserisci il nuovo PIN.

## Riavviare Remote PC

📍 Dove: qualsiasi cartella

- **Windows** (PowerShell):

  ```powershell
  Stop-ScheduledTask -TaskName 'Remote PC'
  Get-NetTCPConnection -LocalPort 8790 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
  Start-ScheduledTask -TaskName 'Remote PC'
  ```

- **macOS** (Terminale): `launchctl kickstart -k gui/$(id -u)/com.remotepc.server`
- **Linux** (terminale): `systemctl --user restart remote-pc`

In alternativa, su tutti i sistemi puoi rilanciare lo script di installazione dalla sua cartella in `installazione`.

## Nome in alto nell'app

Durante l'installazione lo script chiede il **nome da mostrare in alto** nell'app (es. «PC di Mario»). Se premi solo Invio, compare il nome del computer. Per cambiarlo, rilancia lo script di installazione e scrivi il nuovo nome, oppure modifica `"name"` in `data/config.json` e riavvia Remote PC.

## Codice di recupero e indirizzo

Nel file `Remote-pc/data/codice-recupero.txt`, visibile solo sul computer, trovi:

- un **codice di recupero** di 8 cifre da usare al posto del PIN se lo dimentichi. Vale una sola volta: dopo l'uso ne viene creato uno nuovo;
- l'**indirizzo** da scrivere nel browser del telefono (es. `https://192.168.1.23:8790`), aggiornato automaticamente se l'IP del computer cambia (VPN e schede virtuali sono escluse);
- in fondo, i comandi per riavviare Remote PC sul tuo sistema.

## Sul telefono

1. Apri l'indirizzo, compreso `https://` e `:8790`. Se scrivi `http://` vieni portato su `https://` da solo.
2. **Avviso del browser**: il certificato HTTPS è creato dal tuo computer, quindi la prima volta il browser dice che la connessione «non è privata». È normale: tocca **Avanzate → Procedi** (Chrome) o **Mostra dettagli → visita questo sito web** (Safari). La connessione è comunque cifrata.
3. Inserisci il PIN.
4. **Aggiungi alla schermata Home** per usarlo come un'app: iPhone (Safari) Condividi → Aggiungi alla schermata Home; Android (Chrome) menu ⋮ → Aggiungi a schermata Home.

Per togliere l'avviso del tutto (facoltativo, consigliato su iPhone se l'app dalla Home non si apre), installa il certificato del tuo computer sul telefono: apri `https://IP-DEL-COMPUTER:8790/certificato.crt`, poi
- **iPhone**: Impostazioni → Profilo scaricato → Installa; poi Impostazioni → Generali → Info → Impostazioni certificati attendibili → attiva «Remote PC (rete locale)»;
- **Android**: Impostazioni → Sicurezza → Crittografia e credenziali → Installa un certificato → Certificato CA.

Si installa **una volta sola**: resta valido anche quando cambia l'indirizzo del computer. Vale **solo** per gli indirizzi della rete locale (192.168.x, 10.x, 172.16–31.x) e `localhost`: anche se qualcuno rubasse i file di Remote PC, non potrebbe usarlo per far credere al telefono di essere un altro sito (banca, email…).

> **Avevi installato il certificato con una versione precedente?** Quel vecchio certificato era valido per qualsiasi sito, quindi va tolto: su iPhone Impostazioni → Generali → VPN e gestione dispositivi → profilo «Remote PC» → Rimuovi; su Android Impostazioni → Sicurezza → Crittografia e credenziali → Credenziali attendibili → Utente → «Remote PC» → Rimuovi. Poi installa quello nuovo come spiegato sopra.

Quando esci dall'app (Home, cambio app, schermo spento) o premi **Esci** in alto, il PIN viene richiesto di nuovo e l'accesso viene cancellato anche dal computer. In alto nei comandi ci sono quattro schermate, che si aprono senza dover rimettere il PIN:

- **Tastiera**: un campo a schermo intero; ogni lettera arriva subito sulla finestra attiva. **← Esci dalla tastiera** riporta ai comandi.
- **Mouse**: trascina il dito nel riquadro per spostare il cursore; sopra ci sono **Click sinistro** e **Click destro**; con due dita scorri le pagine.
- **Numeri**: tastierino 1–9 e 0, virgola, punto, ⌫ e Invio.
- **Schermo del PC**: vedi lo schermo del computer, aggiornato di continuo (quanto più velocemente il PC riesce, di solito alcune immagini al secondo). Con più monitor, in alto trovi **Schermo 1**, **Schermo 2**…; ★ indica il principale. Allarga con due dita per ingrandire. Con l'interruttore **Tocca per cliccare** acceso, un tocco sull'immagine fa un click nello stesso punto del PC. L'immagine viene catturata solo mentre questa schermata è aperta; con il PC bloccato Windows non la mostra.
  - **Mac**: consenti `node` in **Impostazioni di Sistema → Privacy e sicurezza → Registrazione schermo**.
  - **Linux**: serve X11 con `xrandr` e ImageMagick (`sudo apt install imagemagick`).

Dopo 5 PIN sbagliati **quel telefono** (quell'indirizzo) viene bloccato per 15 minuti; ogni altra serie di 5 errori raddoppia l'attesa (30 minuti, 1 ora…, al massimo 24 ore). Gli altri telefoni non vengono bloccati, così nessuno può chiuderti fuori sbagliando il PIN apposta. Con più di 50 errori in un'ora da tutta la rete, l'abbinamento con il PIN si ferma per tutti fino allo scadere dell'ora. Il blocco resta anche se riavvii Remote PC.

Durante un blocco, inserire il PIN giusto non peggiora nulla: viene semplicemente ignorato finché il blocco non finisce. Per rientrare subito usa il [codice di recupero](#codice-di-recupero-e-indirizzo): funziona sempre durante il blocco del tuo telefono e anche durante quello di tutta la rete, ma in quel caso al massimo 3 tentativi all'ora in tutto.

> **Il blocco per tutti è scattato e non sei stato tu?** Qualcuno collegato alla tua rete sta provando PIN a caso. Cambia il PIN dall'app (con 6 cifre o più), poi controlla nella pagina del router i dispositivi collegati e cambia la password del Wi‑Fi se ne trovi di sconosciuti.

## Il telefono non raggiunge il computer

1. **Indirizzo completo**: `https://IP-DEL-COMPUTER:8790`.
2. **Stessa rete**: niente dati mobili né rete ospiti.
3. **VPN**: se è attiva (es. Proton VPN), abilita «Consenti connessioni LAN» o disattivala.
4. **Windows**: Impostazioni → Rete e Internet → la tua rete → *Tipo di profilo di rete* → **Privata**.
5. **Firewall**: su Mac consenti `node`; su Linux apri la porta 8790 (vedi sopra).
6. **Remote PC acceso?** Sul computer apri `https://localhost:8790`. Se non si apre, rilancia lo script di installazione dalla cartella `installazione` del tuo sistema.
7. **Indirizzo cambiato**: controlla `data/codice-recupero.txt`. Per evitarlo, riserva l'IP del computer nel router (prenotazione DHCP).

## Sicurezza

- Risponde solo a indirizzi della rete locale; le richieste da internet vengono rifiutate.
- Connessione HTTPS: la CA creata sul tuo computer (`data/ca.pem`, chiave in `data/ca-key.pem`) firma il certificato del server (`data/cert.pem`, chiave in `data/key.pem`), rifatto da solo quando cambia l'IP.
- Non aprire la porta 8790 sul router. Per usarlo fuori casa usa una VPN tra i tuoi dispositivi (es. Tailscale).
- Ogni accesso dal telefono scade dopo **12 ore senza uso** (e comunque dopo 30 giorni); al massimo 20 telefoni restano abbinati insieme.
- Hai perso un telefono abbinato? Cambia il PIN dall'app: tutti gli accessi vengono cancellati e ogni telefono dovrà inserire il nuovo PIN. Dal computer: svuota `tokens` in `data/config.json` (`"tokens": []`) e [riavvia Remote PC](#riavviare-remote-pc).
- La cartella `data/` contiene PIN, abbinamenti e chiavi HTTPS: non condividerla e non caricarla su GitHub (è già in `.gitignore`). Su Mac e Linux i file con i segreti sono leggibili solo dal tuo utente. Il PIN non viene scritto nei log.

### Portatile: accettare solo la rete di casa

Al bar, in università o in albergo anche il Wi‑Fi è una «rete locale»: chi è collegato lì potrebbe raggiungere il computer e provare il PIN. Per evitarlo, la prima volta lo script di installazione chiede se accettare il telefono **solo dalla rete attuale** (es. `192.168.1.0/24`); la scelta finisce in `data/config.json`:

```json
"allowedSubnets": ["192.168.1.0/24"]
```

Con `[]` vengono accettate tutte le reti locali, come nelle versioni precedenti. Se cambi router o rete di casa e il telefono riceve «Accesso consentito solo dalla rete di casa», aggiorna questo valore e [riavvia Remote PC](#riavviare-remote-pc). Sul computer stesso (`https://localhost:8790`) funziona sempre.

### Contenuto di `data/config.json`

```json
{
  "pin": "482193",
  "name": "PC di Mario",
  "allowedSubnets": ["192.168.1.0/24"],
  "tokens": [{ "hash": "…", "createdAt": 1764850000000, "lastUsed": 1764853600000 }]
}
```

Le installazioni precedenti, con `tokenHashes`, vengono convertite da sole al primo avvio. Gli errori di PIN sono salvati in `data/tentativi.json`.

## Disinstallazione

- **Windows** — 📍 Dove: `Remote-pc\installazione\windows` (PowerShell)

  ```powershell
  cd $HOME\Remote-pc\installazione\windows
  powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
  ```

- **macOS** — 📍 Dove: `Remote-pc/installazione/mac`

  ```bash
  cd ~/Remote-pc/installazione/mac
  bash uninstall.sh
  ```

- **Linux** — 📍 Dove: `Remote-pc/installazione/linux`

  ```bash
  cd ~/Remote-pc/installazione/linux
  bash uninstall.sh
  ```

Poi puoi cancellare la cartella del progetto.

## Sviluppo

📍 Dove: la cartella del progetto (`Remote-pc`)

```bash
npm test
```

Per chi modifica il progetto con Claude Code:
- `.claude/skills/remote-pc-security` contiene la **checklist di sicurezza** da seguire a ogni modifica e prima di ogni pubblicazione;
- `.claude/settings.json` lancia `npm test` da solo alla fine di ogni risposta di Claude, se sono cambiati file in `programma`, `test` o `installazione`, e lo ferma se i test non passano.

Con `PC_REMOTE_DRY_RUN=1` i comandi vengono solo stampati, non eseguiti. `PC_REMOTE_PLATFORM` (`win32`, `darwin`, `linux`) simula un altro sistema, `PC_REMOTE_PORT` cambia la porta.
