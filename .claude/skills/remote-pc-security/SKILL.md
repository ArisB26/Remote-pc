---
name: remote-pc-security
description: Checklist di sicurezza di Remote PC. Usala prima di ogni commit o push e dopo ogni modifica a programma/server.js, programma/lib/auth.js, programma/lib/cert.js, programma/lib/commands.js, programma/lib/mouse.js, programma/public/app.js o agli script in installazione/.
---

# Sicurezza di Remote PC

Remote PC lascia controllare il computer dal telefono: un errore qui dà a qualcuno sulla rete i comandi del PC. Prima di considerare finita una modifica, controlla ogni punto che la riguarda e dillo nel riepilogo.

## 1. Niente testo dal telefono dentro script o shell

- I comandi partono con `execFile` o `spawn`, **mai** con `exec` né con `shell: true`.
- Il testo scritto dal telefono passa come **variabile d'ambiente** (`PCR_TEXT`, `PCR_KEYS`) o come **argomento dopo `--`** (`xdotool type -- testo`). Non va mai concatenato dentro uno script PowerShell, AppleScript o JXA.
- Il mouse accetta solo numeri interi entro `MAX_STEP` e azioni fisse (`M`, `L`, `R`, `W`).
- Un comando nuovo si aggiunge alle tabelle fisse di `programma/lib/commands.js` per tutti e tre i sistemi.

## 2. Ogni endpoint nuovo è protetto

- Richiede `Authorization: Bearer` (`auth.isAuthorized`), tranne `/api/pair`, le pagine statiche e `/certificato.crt`.
- Passa dai controlli iniziali di `handle`: indirizzo ammesso (`isAllowedAddress`, rispetta `allowedSubnets`) e `Host` locale (`isLocalHost`).
- Legge il corpo con `readBody` o `readJson` (limite di 1 KB, risposta 413).
- Non si usano cookie: l'autenticazione resta solo nell'header, così non serve difendersi dal CSRF.

## 3. Certificati e chiavi

- La CA mantiene `nameConstraints` **critici**, limitati a 127/8, 10/8, 172.16/12, 192.168/16 e `localhost`.
- Il certificato del server ha `CA:FALSE`, dura al massimo 825 giorni ed è firmato dalla CA.
- `/certificato.crt` serve solo la CA, mai una chiave.
- Le chiavi (`key.pem`, `ca-key.pem`) e i file con segreti (`config.json`, `codice-recupero.txt`, `tentativi.json`) si scrivono a 0600, in modo atomico (`writeSecret`, `writePrivateFile`).

## 4. PIN, blocchi e token

- Il PIN ha da 1 a 8 cifre per scelta del proprietario: non cambiare la lunghezza senza chiederglielo.
- Confronti sempre con `timingSafeEqual` su hash SHA-256. Sul disco si salva solo l'hash dei token.
- Blocco per indirizzo che raddoppia fino a 24 ore, limite globale di 50 errori all'ora, entrambi salvati in `data/tentativi.json`.
- Durante un blocco i tentativi non lo allungano. Il codice di recupero funziona, con un limite di 3 tentativi all'ora durante il blocco globale.
- I token scadono dopo 12 ore senza uso e dopo 30 giorni; al massimo 20. `/api/logout` e il cambio PIN li cancellano.
- Il PIN non compare mai nei log del server.

## 5. Test e compatibilità

- Ogni modifica che tocca uno dei punti sopra ha un test in `test/security.test.js` (o in `test/platforms.test.js` per comandi e mouse).
- `npm test` dalla cartella principale deve passare.
- Le installazioni esistenti (`data/` vecchia, `tokenHashes`, certificato autofirmato) devono avviarsi senza errori.
- Windows, macOS e Linux: se non puoi provare un sistema, usa `PC_REMOTE_PLATFORM` e `PC_REMOTE_DRY_RUN` e dillo.

## Riepilogo da dare

Elenca i punti controllati, i test aggiunti e cosa va provato a mano su un telefono vero.
