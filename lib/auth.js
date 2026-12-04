import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';

// PIN predefinito alla prima installazione: va cambiato (vedi README).
export const DEFAULT_PIN = '0000';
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
  // Indirizzi del PC sulla rete di casa (IPv4 privati), da scrivere nel browser del telefono.
  function localAddresses() {
    const port = Number(process.env.PC_REMOTE_PORT) || 8790;
    const ips = [];
    // Esclude VPN e schede virtuali (Proton, VirtualBox, VMware, WSL...): dal telefono non si raggiungono.
    const virtual = /virtual|vbox|vmware|vethernet|hyper-v|proton|wireguard|openvpn|tailscale|zerotier|hamachi|\btap\b|\btun\b|wintun|loopback|bluetooth/i;
    for (const [name, list] of Object.entries(networkInterfaces())) {
      if (virtual.test(name)) continue;
      for (const net of list ?? []) {
        if (net.family !== 'IPv4' || net.internal) continue;
        if (/^192\.168\.56\./.test(net.address) || /^10\.2\.0\./.test(net.address)) continue;
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address)) ips.push(`http://${net.address}:${port}`);
      }
    }
    return ips;
  }
  let lastAddresses = '';
  function writeRecoveryFile() {
    const addresses = localAddresses();
    lastAddresses = addresses.join(' ');
    writeFileSync(recoveryFile, [
      `Codice di recupero PC Remote: ${recoveryCode}`,
      `Inseriscilo sul telefono al posto del PIN. Vale una sola volta: dopo l'uso ne viene creato uno nuovo.`,
      '',
      'Indirizzo da scrivere nel browser del telefono:',
      ...(addresses.length ? addresses.map((a) => `  ${a}`) : ['  (il PC non è collegato a nessuna rete)']),
      '',
      '',
      `cd ${join(import.meta.dirname, '..')}`,
      'powershell -ExecutionPolicy Bypass -File .\\install.ps1',
      '',
    ].join('\r\n'));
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
