import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { localAddresses } from './network.js';
import { PLATFORM } from './commands.js';

// PIN delle vecchie installazioni: chi lo ha ancora riceve un avviso all'avvio.
export const DEFAULT_PIN = '0000';
// Il PIN ha da 1 a 8 cifre; quello creato all'installazione ne ha 6, casuali.
export const PIN_PATTERN = /^\d{1,8}$/;
// Nome mostrato in alto nell'app: lo sceglie chi installa (vedi lib/set-name.js); se vuoto, il nome del PC.
export const MAX_NAME = 40;

// Blocco per indirizzo: ogni 5 errori il blocco raddoppia (15 min, 30, 60…) fino a 24 ore.
const MAX_WRONG_PINS = 5;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_BLOCK_MS = 24 * 3600 * 1000;
// Limite per tutta la rete: chi cambia indirizzo a ogni tentativo viene fermato qui.
const GLOBAL_MAX_WRONG = 50;
const GLOBAL_WINDOW_MS = 3600 * 1000;
// Durante il blocco per tutta la rete resta solo il codice di recupero, con un limite suo:
// 3 tentativi all'ora in tutto. Con 100 milioni di combinazioni resta impossibile da indovinare.
const RECOVERY_MAX_TRIES = 3;
// Indirizzi ricordati al massimo, e per quanto tempo dopo l'ultimo errore.
const MAX_TRACKED_IPS = 500;
const FORGET_IP_MS = 7 * 24 * 3600 * 1000;

// Token: scadono dopo 12 ore senza uso e comunque dopo 30 giorni; al massimo 20 telefoni abbinati.
const TOKEN_IDLE_MS = 12 * 3600 * 1000;
const TOKEN_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const MAX_TOKENS = 20;
// lastUsed viene salvato su disco al massimo ogni 5 minuti, non a ogni richiesta.
const SAVE_USAGE_MS = 5 * 60 * 1000;

function sha256(text) {
  return createHash('sha256').update(text).digest();
}

export function randomPin() {
  return String(randomInt(1_000_000)).padStart(6, '0');
}

// Scrive un file leggibile solo dall'utente, passando da un file temporaneo:
// un arresto a metà non lo corrompe. Su Windows i permessi Unix vengono ignorati.
export function writePrivateFile(file, content) {
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600 });
  try { chmodSync(temporary, 0o600); } catch { /* file system senza permessi Unix */ }
  renameSync(temporary, file);
}

// Rende privati i file creati dalle versioni precedenti, che erano leggibili da tutti.
function protectExisting(files) {
  if (PLATFORM === 'win32') return;
  for (const file of files) {
    try { chmodSync(file, 0o600); } catch { /* il file non esiste */ }
  }
}

// Il vecchio formato salvava solo l'hash dei token: diventano token usati adesso.
function migrateTokens(config, now) {
  if (Array.isArray(config.tokenHashes)) {
    config.tokens = config.tokenHashes.map((hash) => ({ hash, createdAt: now, lastUsed: now }));
    delete config.tokenHashes;
    return true;
  }
  return false;
}

export function loadConfig(file) {
  if (!existsSync(file)) return null;
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Gestito sotto, insieme ai contenuti non validi.
  }
  const tokens = config?.tokens ?? config?.tokenHashes?.map((hash) => ({ hash }));
  const valid =
    PIN_PATTERN.test(config?.pin) &&
    Array.isArray(tokens) &&
    tokens.every((token) => /^[0-9a-f]{64}$/.test(token?.hash)) &&
    (config.allowedSubnets === undefined || Array.isArray(config.allowedSubnets));
  if (!valid) {
    throw new Error(`Configurazione non valida: elimina ${file} e riavvia per ripetere l'abbinamento.`);
  }
  return config;
}

// Comandi per riavviare Remote PC, scritti in fondo a codice-recupero.txt.
// Comandi scritti in fondo a codice-recupero.txt: prima per riaccendere il server, poi per reinstallarlo.
function restartCommands() {
  const root = join(import.meta.dirname, '..', '..');
  const start = {
    win32: ["In caso di spegnimento del server, in PowerShell:", "  Start-ScheduledTask -TaskName 'Remote PC'"],
    darwin: ['In caso di spegnimento del server, nel Terminale:', '  launchctl kickstart -k gui/$(id -u)/com.remotepc.server'],
    linux: ['In caso di spegnimento del server, nel terminale:', '  systemctl --user restart remote-pc'],
  }[PLATFORM] ?? [];
  const reinstall = PLATFORM === 'win32'
    ? [`  cd ${join(root, 'installazione', 'windows')}`, '  powershell -ExecutionPolicy Bypass -File .\\install.ps1']
    : [`  cd "${join(root, 'installazione', PLATFORM === 'darwin' ? 'mac' : 'linux')}"`, '  bash install.sh'];
  return [...start, '', 'Se non basta, reinstalla Remote PC (PIN e abbinamenti restano):', ...reinstall];
}

function saveConfig(file, config) {
  writePrivateFile(file, JSON.stringify(config, null, 2));
}

function loadAttempts(file) {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    return {
      ips: saved.ips && typeof saved.ips === 'object' ? saved.ips : {},
      global: Array.isArray(saved.global) ? saved.global.filter(Number.isFinite) : [],
      recovery: Array.isArray(saved.recovery) ? saved.recovery.filter(Number.isFinite) : [],
    };
  } catch {
    return { ips: {}, global: [], recovery: [] };
  }
}

export function createAuth(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'config.json');
  const recoveryFile = join(dataDir, 'codice-recupero.txt');
  const attemptsFile = join(dataDir, 'tentativi.json');
  protectExisting([file, recoveryFile, attemptsFile, join(dataDir, 'key.pem'), join(dataDir, 'ca-key.pem')]);

  let config = loadConfig(file);
  if (!config) {
    // Prima installazione: PIN casuale, mostrato alla fine dello script di installazione.
    config = { pin: randomPin(), tokens: [] };
    saveConfig(file, config);
  } else if (migrateTokens(config, Date.now())) {
    saveConfig(file, config);
  }

  // Codice di recupero monouso: visibile solo sul PC, cambia dopo ogni uso.
  let recoveryCode = null;
  let lastAddresses = '';
  function writeRecoveryFile() {
    const addresses = localAddresses();
    lastAddresses = addresses.join(' ');
    writePrivateFile(recoveryFile, [
      `Codice di recupero Remote PC: ${recoveryCode}`,
      `Inseriscilo sul telefono al posto del PIN. Vale una sola volta: dopo l'uso ne viene creato uno nuovo.`,
      '',
      'Indirizzo da scrivere nel browser del telefono:',
      ...(addresses.length ? addresses.map((a) => `  ${a}`) : ['  (il PC non è collegato a nessuna rete)']),
      '',
      '',
      ...restartCommands(),
      '',
    ].join(PLATFORM === 'win32' ? '\r\n' : '\n'));
  }
  function newRecoveryCode() {
    recoveryCode = String(randomInt(100_000_000)).padStart(8, '0');
    writeRecoveryFile();
  }
  if (existsSync(recoveryFile)) {
    recoveryCode = /(\d{8})/.exec(readFileSync(recoveryFile, 'utf8'))?.[1] ?? null;
  }
  if (!recoveryCode) newRecoveryCode();
  else writeRecoveryFile();
  // Se l'indirizzo del PC cambia mentre il server è acceso, aggiorna il file.
  setInterval(() => {
    if (localAddresses().join(' ') !== lastAddresses) writeRecoveryFile();
  }, 30_000).unref();

  // --- Tentativi sbagliati: salvati in data/, così un riavvio non azzera il blocco ---
  const attempts = loadAttempts(attemptsFile);
  function saveAttempts() {
    writePrivateFile(attemptsFile, JSON.stringify(attempts));
  }
  function cleanAttempts(now) {
    attempts.global = attempts.global.filter((t) => now - t < GLOBAL_WINDOW_MS);
    attempts.recovery = attempts.recovery.filter((t) => now - t < GLOBAL_WINDOW_MS);
    for (const [ip, entry] of Object.entries(attempts.ips)) {
      if (now - (entry.last ?? 0) > FORGET_IP_MS) delete attempts.ips[ip];
    }
    // Troppi indirizzi: si dimenticano quelli fermi da più tempo.
    const ips = Object.entries(attempts.ips);
    if (ips.length > MAX_TRACKED_IPS) {
      ips.sort((a, b) => a[1].last - b[1].last);
      for (const [ip] of ips.slice(0, ips.length - MAX_TRACKED_IPS)) delete attempts.ips[ip];
    }
  }
  function globalBlockedUntil(now) {
    const recent = attempts.global.filter((t) => now - t < GLOBAL_WINDOW_MS);
    return recent.length >= GLOBAL_MAX_WRONG ? recent[recent.length - GLOBAL_MAX_WRONG] + GLOBAL_WINDOW_MS : 0;
  }
  function ipBlockedUntil(ip) {
    return attempts.ips[ip]?.blockedUntil ?? 0;
  }
  function recordWrong(ip, now) {
    const entry = attempts.ips[ip] ?? { wrong: 0, blocks: 0, blockedUntil: 0 };
    entry.wrong += 1;
    entry.last = now;
    if (entry.wrong >= MAX_WRONG_PINS) {
      entry.wrong = 0;
      entry.blockedUntil = now + Math.min(BLOCK_MS * 2 ** entry.blocks, MAX_BLOCK_MS);
      entry.blocks += 1;
    }
    attempts.ips[ip] = entry;
    attempts.global.push(now);
    cleanAttempts(now);
    saveAttempts();
  }

  // --- Token ---
  let usageDirty = false;
  function isExpired(token, now) {
    return now - token.lastUsed > TOKEN_IDLE_MS || now - token.createdAt > TOKEN_MAX_AGE_MS;
  }
  function saveTokens(tokens) {
    config = { ...config, tokens };
    saveConfig(file, config);
    usageDirty = false;
  }
  function findToken(authorization = '') {
    const token = /^Bearer (\S+)$/i.exec(authorization)?.[1];
    if (!token) return null;
    const hash = sha256(token);
    const now = Date.now();
    return config.tokens.find((known) =>
      timingSafeEqual(hash, Buffer.from(known.hash, 'hex')) && !isExpired(known, now)) ?? null;
  }
  setInterval(() => {
    if (usageDirty) saveTokens(config.tokens.filter((t) => !isExpired(t, Date.now())));
  }, SAVE_USAGE_MS).unref();

  return {
    get pin() {
      return config.pin;
    },

    get name() {
      return typeof config.name === 'string' && config.name.trim() ? config.name.slice(0, MAX_NAME) : hostname();
    },

    get allowedSubnets() {
      return config.allowedSubnets ?? [];
    },

    // Millisecondi che mancano alla fine del blocco per questo indirizzo (0 = non bloccato).
    blockedFor(ip = '') {
      const now = Date.now();
      return Math.max(0, ipBlockedUntil(ip) - now, globalBlockedUntil(now) - now);
    },

    // Restituisce un nuovo token, o null se il PIN è errato o l'abbinamento è bloccato.
    // Durante un blocco vale solo il codice di recupero, così il proprietario può sempre rientrare:
    // - indirizzo bloccato: gli altri tentativi vengono ignorati, senza allungare il blocco
    //   (anche il PIN giusto, che altrimenti conterebbe come errore);
    // - blocco per tutta la rete: al massimo 3 tentativi all'ora con codici di 8 cifre.
    pair(pin, ip = '') {
      const now = Date.now();
      const recoveryOk = timingSafeEqual(sha256(pin), sha256(recoveryCode));
      if (globalBlockedUntil(now) > now) {
        if (!/^\d{8}$/.test(pin)) return null;
        cleanAttempts(now);
        if (attempts.recovery.length >= RECOVERY_MAX_TRIES) return null;
        attempts.recovery.push(now);
        saveAttempts();
        if (!recoveryOk) return null;
      } else if (ipBlockedUntil(ip) > now) {
        if (!recoveryOk) return null;
      } else if (!recoveryOk && !timingSafeEqual(sha256(pin), sha256(config.pin))) {
        recordWrong(ip, now);
        return null;
      }
      if (recoveryOk) newRecoveryCode();
      if (attempts.ips[ip]) {
        delete attempts.ips[ip];
        saveAttempts();
      }
      const token = randomBytes(32).toString('base64url');
      const tokens = config.tokens.filter((t) => !isExpired(t, now));
      tokens.push({ hash: sha256(token).toString('hex'), createdAt: now, lastUsed: now });
      // Oltre il tetto si toglie il token usato meno di recente.
      tokens.sort((a, b) => b.lastUsed - a.lastUsed);
      saveTokens(tokens.slice(0, MAX_TOKENS));
      return token;
    },

    isAuthorized(authorization) {
      const token = findToken(authorization);
      if (!token) return false;
      token.lastUsed = Date.now();
      usageDirty = true;
      return true;
    },

    // Elimina il token dal PC: chi lo avesse copiato non può più usarlo.
    logout(authorization) {
      const token = findToken(authorization);
      if (!token) return false;
      saveTokens(config.tokens.filter((t) => t !== token));
      return true;
    },

    // Cambia il PIN dopo aver verificato quello attuale. Tutti i telefoni dovranno rimetterlo.
    // Un PIN attuale sbagliato conta come un tentativo sbagliato.
    changePin(current, next, ip = '') {
      if (!PIN_PATTERN.test(next)) return 'invalid';
      if (this.blockedFor(ip) > 0) return 'blocked';
      if (!timingSafeEqual(sha256(current), sha256(config.pin))) {
        recordWrong(ip, Date.now());
        return 'wrong';
      }
      config = { ...config, pin: next, tokens: [] };
      saveConfig(file, config);
      return 'ok';
    },
  };
}
