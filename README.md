# Remote PC

Controlla il tuo PC Windows dal telefono, sulla rete di casa: tasti (Esc, Invio, frecce, volume, Copia/Incolla, Spazio), una tastiera a schermo intero per scrivere sul PC, chiudi la finestra attiva (Alt+F4), blocca o spegni il PC.

Ogni installazione funziona **solo sul PC dove viene installata**: il telefono si collega all'indirizzo di quel PC nella rete locale. Nessun server esterno, nessun account.

> ## ⚠️ PIN predefinito: `0000`
>
> Alla prima installazione il PIN è **`0000`**. Chiunque sia sulla tua stessa rete Wi‑Fi e conosca questo progetto può provarlo, quindi **cambialo subito** (vedi [Cambiare il PIN](#cambiare-il-pin)).

## Requisiti

- Windows 10 o 11
- [Node.js](https://nodejs.org) 24.2 o successivo
- Telefono e PC sulla stessa rete (Wi‑Fi o cavo sullo stesso router)

## Installazione

1. Scarica il progetto (pulsante **Code → Download ZIP**, poi estrai) oppure clonalo con `git clone`.
2. Apri PowerShell nella cartella del progetto ed esegui:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

3. Conferma la richiesta di amministratore di Windows.
4. Lo script mostra l'**indirizzo** da aprire sul telefono (es. `http://192.168.1.23:8790`) e il **PIN**.

Da quel momento Remote PC parte da solo a ogni accesso a Windows.

> `-ExecutionPolicy Bypass` serve perché Windows di solito blocca gli script `.ps1`; vale solo per quel comando e non cambia le impostazioni del PC.

## Cambiare il PIN

1. Apri il file `data\config.json` nella cartella del progetto (es. con Blocco note):

   ```powershell
   notepad .\data\config.json
   ```

2. Cambia il valore di `"pin"`. Deve avere **da 4 a 8 cifre** e stare **tra virgolette**:

   ```json
   "pin": "4821",
   ```

   Non toccare `tokenHashes`.

3. Salva e riavvia Remote PC (il PIN viene letto solo all'avvio):

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

4. Sul telefono chiudi del tutto l'app e riaprila, poi inserisci il nuovo PIN.

## Codice di recupero e indirizzo

Nel file `data\codice-recupero.txt`, visibile solo sul PC, trovi:

- un **codice di recupero** di 8 cifre da usare al posto del PIN se lo dimentichi. Vale una sola volta: dopo l'uso ne viene creato uno nuovo;
- l'**indirizzo** da scrivere nel browser del telefono, aggiornato automaticamente se l'IP del PC cambia (VPN e schede virtuali sono escluse);
- in fondo, i comandi per riavviare Remote PC.

```powershell
notepad .\data\codice-recupero.txt
```

## Sul telefono

- Apri l'indirizzo, compreso `http://` e `:8790`, e inserisci il PIN.
- **Aggiungi alla schermata Home** per usarlo come un'app: su iPhone (Safari) Condividi → Aggiungi alla schermata Home; su Android (Chrome) menu ⋮ → Aggiungi a schermata Home.
- Quando esci dall'app (Home, cambio app, schermo spento) o premi **Esci** in alto, il PIN viene richiesto di nuovo.
- **Tastiera**: apre un campo a schermo intero; ogni lettera scritta arriva subito sulla finestra attiva del PC. **← Esci dalla tastiera** riporta ai comandi.

Dopo 5 PIN sbagliati l'accesso si blocca per 15 minuti (riavviare Remote PC azzera il blocco).

## Il telefono non raggiunge il PC

1. **Indirizzo completo**: `http://IP-DEL-PC:8790` (non `https`).
2. **Stessa rete**: niente dati mobili né rete ospiti.
3. **VPN**: se è attiva (es. Proton VPN), abilita «Consenti connessioni LAN» o disattivala.
4. **Rete privata**: Impostazioni → Rete e Internet → la tua rete → *Tipo di profilo di rete* → **Privata**.
5. **Remote PC acceso?** Prova sul PC `http://localhost:8790`. Se non si apre, riavvialo con `install.ps1`.
6. **Indirizzo cambiato**: controlla `data\codice-recupero.txt`. Per evitarlo, riserva l'IP del PC nel router (prenotazione DHCP).

## Sicurezza

- Funziona solo da indirizzi della rete locale; le richieste da internet vengono rifiutate.
- La connessione non è cifrata (HTTP): usalo solo su una rete di cui ti fidi.
- Non aprire la porta 8790 sul router. Per usarlo fuori casa usa una VPN tra i tuoi dispositivi (es. Tailscale).
- Hai perso un telefono abbinato? Cambia il PIN e svuota `tokenHashes` in `data\config.json` (`"tokenHashes": []`), poi riavvia: tutti i telefoni dovranno inserire di nuovo il PIN.
- La cartella `data\` contiene PIN e abbinamenti: non condividerla e non caricarla su GitHub (è già in `.gitignore`).

## Disinstallazione

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

Rimuove l'avvio automatico e la regola del firewall. Poi puoi cancellare la cartella.

## Sviluppo

```powershell
npm test
```

Con `PC_REMOTE_DRY_RUN=1` i comandi vengono solo stampati, non eseguiti.
