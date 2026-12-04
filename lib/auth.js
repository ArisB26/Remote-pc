import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { localAddresses } from './network.js';
import { PLATFORM } from './commands.js';

// PIN predefinito alla prima installazione: va cambiato (vedi README).
export const DEFAULT_PIN = '0000';
// Nome mostrato in alto nell'app: lo sceglie chi installa (vedi lib/set-name.js); se vuoto, il nome del PC.
export const MAX_NAME = 40;
const MAX_WRONG_PINS = 5;
const BLOCK_MS = 15 * 60 * 1000;

function sha256(text) {
  return createHash('sha256').update(text).digest();
}

function loadConfig(file) {
  if (!existsSync(file)) return null;
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Gestito sotto, insieme ai contenuti non validi.
  }
  const valid =
    /^\d{4,8}$/.test(config?.pin) &&
    Array.isArray(config.tokenHashes) &&
    config.tokenHashes.every((hash) => /^[0-9a-f]{64}$/.test(hash));
  if (!valid) {
    throw new Error(`Configurazione non valida: elimina ${file} e riavvia per ripetere l'abbinamento.`);
  }
  return config;
}

// Comandi per riavviare Remote PC, scritti in fondo a codice-recupero.txt.
function restartCommands() {
  const root = join(import.meta.dirname, '..');
  if (PLATFORM === 'win32') {
    return [`cd ${join(root, 'windows')}`, 'powershell -ExecutionPolicy Bypass -File .\\install.ps1'];
  }
  const folder = PLATFORM === 'darwin' ? 'mac' : 'linux';
  return [`cd "${join(root, folder)}"`, 'bash install.sh'];
}

function saveConfig(file, config) {
  // Scrittura su file temporaneo: un arresto a metà non corrompe la configurazione.
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(config, null, 2));
  renameSync(temporary, file);
}

export function createAuth(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'config.json');

  let config = loadConfig(file);
  if (!config) {
    config = { pin: DEFAULT_PIN, tokenHashes: [] };
    saveConfig(file, config);
  }

  // Codice di recupero monouso: visibile solo sul PC, cambia dopo ogni uso.
  const recoveryFile = join(dataDir, 'codice-recupero.txt');
  let recoveryCode = null;
  let lastAddresses = '';
  function writeRecoveryFile() {
    const addresses = localAddresses();
    lastAddresses = addresses.join(' ');
    writeFileSync(recoveryFile, [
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

  let wrongPins = 0;
  let blockedUntil = 0;

  return {
    pin: config.pin,

    get name() {
      return typeof config.name === 'string' && config.name.trim() ? config.name.slice(0, MAX_NAME) : hostname();
    },

    isBlocked() {
      return Date.now() < blockedUntil;
    },

    // Restituisce un nuovo token, o null se il PIN è errato o l'abbinamento è bloccato.
    pair(pin) {
      if (this.isBlocked()) return null;
      const pinOk = timingSafeEqual(sha256(pin), sha256(config.pin));
      const recoveryOk = timingSafeEqual(sha256(pin), sha256(recoveryCode));
      if (recoveryOk) newRecoveryCode();
      if (!pinOk && !recoveryOk) {
        wrongPins += 1;
        if (wrongPins >= MAX_WRONG_PINS) {
          wrongPins = 0;
          blockedUntil = Date.now() + BLOCK_MS;
        }
        return null;
      }
      wrongPins = 0;
      const token = randomBytes(32).toString('base64url');
      const updated = { ...config, tokenHashes: [...config.tokenHashes, sha256(token).toString('hex')] };
      saveConfig(file, updated);
      config = updated;
      return token;
    },

    isAuthorized(authorization = '') {
      const token = /^Bearer (\S+)$/i.exec(authorization)?.[1];
      if (!token) return false;
      const hash = sha256(token);
      return config.tokenHashes.some((known) => timingSafeEqual(hash, Buffer.from(known, 'hex')));
    },
  };
}
