import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
const { BlockList, isIPv4 } = net;
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAuth, DEFAULT_PIN } from './lib/auth.js';
import { hasCommand, PLATFORM, runCommand, typeText } from './lib/commands.js';
import { loadCertificate } from './lib/cert.js';
import { mouseAction } from './lib/mouse.js';
import { captureScreen, listScreens } from './lib/screen.js';
import { localIPs, PORT } from './lib/network.js';

const MAX_BODY_BYTES = 1024;
const COMMANDS_PATH = '/api/commands/';

const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.png': ['icon.png', 'image/png'],
};

const privateNetworks = new BlockList();
privateNetworks.addSubnet('127.0.0.0', 8);
privateNetworks.addSubnet('10.0.0.0', 8);
privateNetworks.addSubnet('172.16.0.0', 12);
privateNetworks.addSubnet('192.168.0.0', 16);
privateNetworks.addSubnet('169.254.0.0', 16);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Il server ascolta solo su IPv4: ogni altro indirizzo è rifiutato.
export function isPrivateAddress(address = '') {
  const ipv4 = address.replace(/^::ffff:/i, '');
  return isIPv4(ipv4) && privateNetworks.check(ipv4);
}

// Reti scelte in config.json (allowedSubnets, es. ["192.168.1.0/24"]). Vuoto = tutte le reti private.
// Il PC stesso (127.x) è sempre accettato. Le voci non valide vengono ignorate.
let subnetCache = { key: null, list: null };
function subnetList(subnets) {
  const key = JSON.stringify(subnets);
  if (subnetCache.key === key) return subnetCache.list;
  const list = new BlockList();
  let valid = 0;
  for (const entry of subnets) {
    const [ip, prefix] = String(entry).split('/');
    if (isIPv4(ip) && /^\d{1,2}$/.test(prefix) && Number(prefix) <= 32) {
      list.addSubnet(ip, Number(prefix));
      valid += 1;
    } else {
      console.warn(`allowedSubnets: «${entry}» non è una rete valida (es. 192.168.1.0/24), ignorata.`);
    }
  }
  subnetCache = { key, list: valid ? list : null };
  return subnetCache.list;
}

export function isAllowedAddress(address = '', subnets = []) {
  if (!isPrivateAddress(address)) return false;
  const ipv4 = address.replace(/^::ffff:/i, '');
  if (ipv4.startsWith('127.')) return true;
  const list = subnetList(subnets);
  return !list || list.check(ipv4);
}

// Accetta solo richieste indirizzate a localhost o a un IP locale: difende dal DNS rebinding,
// cioè da un sito esterno che si fa risolvere nell'IP del PC.
export function isLocalHost(host = '') {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return name === 'localhost' || isPrivateAddress(name);
}

function clientIP(req) {
  return (req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function sendStatic(res, [name, contentType]) {
  const content = await readFile(join(import.meta.dirname, 'public', name));
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
  });
  res.end(content);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      // Oltre il limite si risponde subito e il resto dei dati viene scartato senza conservarlo.
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, 'Richiesta troppo grande'));
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  try {
    return JSON.parse(await readBody(req));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    return null;
  }
}

async function readPin(req) {
  const pin = (await readJson(req))?.pin;
  if (typeof pin !== 'string') throw new HttpError(400, 'Richiesta non valida');
  return pin;
}

function blockedError(ms) {
  const minutes = Math.ceil(ms / 60_000);
  const wait = minutes >= 120 ? `${Math.ceil(minutes / 60)} ore` : minutes === 1 ? '1 minuto' : `${minutes} minuti`;
  return new HttpError(429, `Troppi tentativi sbagliati: riprova tra ${wait}`);
}

// Sessione Linux Wayland: tasti, tastiera e mouse non funzionano (xdotool richiede X11).
const WAYLAND = PLATFORM === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland';

async function handle(req, res, auth) {
  if (!isAllowedAddress(req.socket.remoteAddress, auth.allowedSubnets)) {
    throw new HttpError(403, 'Accesso consentito solo dalla rete di casa');
  }
  if (!isLocalHost(req.headers.host)) throw new HttpError(403, 'Indirizzo non valido');

  const path = req.url.split('?')[0];

  if (req.method === 'GET' && Object.hasOwn(staticFiles, path)) {
    return sendStatic(res, staticFiles[path]);
  }

  // Certificato pubblico, da installare sul telefono per togliere l'avviso del browser (facoltativo).
  // Solo la CA (stabile): si installa una volta e resta valida anche quando cambia l'IP del PC.
  if (req.method === 'GET' && path === '/certificato.crt' && certificate) {
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="RemotePC.crt"',
    });
    return res.end(certificate.ca);
  }

  if (req.method === 'POST' && path === '/api/pair') {
    const pin = await readPin(req);
    const ip = clientIP(req);
    const wasBlocked = auth.blockedFor(ip) > 0;
    const token = auth.pair(pin, ip);
    // Il tentativo che fa scattare il blocco risponde ancora «PIN errato»; i successivi 429.
    if (!token) throw wasBlocked ? blockedError(auth.blockedFor(ip)) : new HttpError(401, 'PIN errato');
    return sendJson(res, 200, { token });
  }

  const isStatus = req.method === 'GET' && path === '/api/status';
  const isCommand = req.method === 'POST' && path.startsWith(COMMANDS_PATH);
  const isType = req.method === 'POST' && path === '/api/type';
  const isMouse = req.method === 'POST' && path === '/api/mouse';
  const isLogout = req.method === 'POST' && path === '/api/logout';
  const isPin = req.method === 'POST' && path === '/api/pin';
  const isScreens = req.method === 'GET' && path === '/api/screens';
  const isScreen = req.method === 'GET' && path === '/api/screen';
  if (!isStatus && !isCommand && !isType && !isMouse && !isLogout && !isPin && !isScreens && !isScreen) {
    throw new HttpError(404, 'Pagina non trovata');
  }

  if (!auth.isAuthorized(req.headers.authorization)) {
    throw new HttpError(401, 'Telefono non abbinato');
  }
  if (isStatus) return sendJson(res, 200, { name: auth.name, wayland: WAYLAND, platform: PLATFORM });

  // Schermo: elenco dei monitor e immagine di uno di essi. Solo con il telefono abbinato.
  if (isScreens) {
    try {
      const screens = await listScreens();
      return sendJson(res, 200, { screens: screens.map(({ id, width, height, primary }) => ({ id, width, height, primary })) });
    } catch (error) {
      console.error(error.message);
      throw new HttpError(500, 'Impossibile leggere i monitor del PC');
    }
  }
  if (isScreen) {
    const id = Number(new URL(req.url, 'http://x').searchParams.get('id'));
    if (!Number.isInteger(id) || id < 0) throw new HttpError(400, 'Monitor non valido');
    let image;
    try {
      image = await captureScreen(id);
    } catch (error) {
      if (/non valid/.test(error.message)) throw new HttpError(404, 'Monitor non trovato');
      console.error(error.message);
      // Problemi di preparazione (compilatore, antivirus): il motivo aiuta a risolvere.
      const reason = /Compila|csc|ENOENT|EACCES|EPERM/.test(error.message) ? error.message.slice(0, 200) : 'il PC potrebbe essere bloccato';
      throw new HttpError(503, `Schermo non disponibile: ${reason}`);
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(image);
  }

  if (isLogout) {
    auth.logout(req.headers.authorization);
    return sendJson(res, 200, { ok: true });
  }

  if (isPin) {
    const data = await readJson(req);
    if (typeof data?.current !== 'string' || typeof data?.next !== 'string') {
      throw new HttpError(400, 'Richiesta non valida');
    }
    const ip = clientIP(req);
    const result = auth.changePin(data.current, data.next, ip);
    if (result === 'invalid') throw new HttpError(400, 'Il nuovo PIN deve avere da 1 a 8 cifre');
    if (result === 'blocked') throw blockedError(auth.blockedFor(ip));
    if (result === 'wrong') throw new HttpError(403, 'PIN attuale errato');
    return sendJson(res, 200, { ok: true });
  }

  if (isMouse) {
    const data = await readJson(req);
    try {
      await mouseAction(data);
    } catch (error) {
      if (/non valid/.test(error.message)) throw new HttpError(400, 'Comando del mouse non valido');
      console.error(error);
      throw new HttpError(500, 'Comando del mouse non riuscito');
    }
    return sendJson(res, 200, { ok: true });
  }

  if (isType) {
    const data = await readJson(req);
    const text = data?.text ?? '';
    const backspaces = data?.backspaces ?? 0;
    try {
      await typeText(text, backspaces);
    } catch (error) {
      console.error(error);
      throw new HttpError(400, 'Testo non valido');
    }
    return sendJson(res, 200, { ok: true });
  }

  const id = path.slice(COMMANDS_PATH.length);
  if (!hasCommand(id)) throw new HttpError(404, 'Comando sconosciuto');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new HttpError(413, 'Richiesta troppo grande');
  try {
    await runCommand(id);
  } catch (error) {
    console.error(error);
    throw new HttpError(500, 'Comando non riuscito');
  }
  sendJson(res, 200, { ok: true });
}

let certificate = null;

function handler(auth) {
  return async (req, res) => {
    try {
      await handle(req, res, auth);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      sendJson(res, error.status ?? 500, { error: error.status ? error.message : 'Errore interno del PC' });
    }
  };
}

// Server HTTP semplice (usato dai test).
export function createServer(auth) {
  return http.createServer(handler(auth));
}

// Server HTTPS sulla porta indicata. Chi apre per errore http:// sulla stessa porta
// viene reindirizzato a https://.
export function createSecureServer(auth, tls) {
  certificate = tls;
  const secure = https.createServer({ cert: tls.cert, key: tls.key }, handler(auth));
  const redirect = http.createServer((req, res) => {
    if (!isAllowedAddress(req.socket.remoteAddress, auth.allowedSubnets) || !isLocalHost(req.headers.host)) {
      res.writeHead(403);
      return res.end();
    }
    const host = (req.headers.host || '').replace(/[^\w.:\-\[\]]/g, '');
    res.writeHead(301, { Location: `https://${host}${req.url.startsWith('/') ? req.url : '/'}` });
    res.end();
  });
  const server = net.createServer((socket) => {
    socket.once('data', (first) => {
      socket.pause();
      socket.unshift(first);
      // 0x16 = inizio di una connessione TLS (HTTPS).
      (first[0] === 0x16 ? secure : redirect).emit('connection', socket);
      process.nextTick(() => socket.resume());
    });
    socket.on('error', () => socket.destroy());
  });
  server.updateCertificate = (next) => {
    certificate = next;
    secure.setSecureContext({ cert: next.cert, key: next.key });
  };
  return server;
}

// Avviato direttamente (node server.js), non importato dai test.
// Non si usa import.meta.main per funzionare anche con Node 22.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dataDir = process.env.PC_REMOTE_DATA || join(import.meta.dirname, '..', 'data');
  const auth = createAuth(dataDir);
  const server = createSecureServer(auth, loadCertificate(dataDir, localIPs()));
  // Se l'indirizzo del PC cambia, il certificato viene rifatto per includerlo.
  setInterval(() => {
    const next = loadCertificate(dataDir, localIPs());
    if (next.created) server.updateCertificate(next);
  }, 30_000).unref();
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `La porta ${PORT} è già in uso.` : error);
    process.exit(1);
  });
  server.listen(PORT, '0.0.0.0', () => {
    // Il PIN non viene stampato: questo testo finisce nei log (data/server.log, journal).
    console.log(`Remote PC in ascolto (HTTPS) sulla porta ${PORT}.`);
    for (const ip of localIPs()) console.log(`  Indirizzo: https://${ip}:${PORT}`);
    if (auth.pin === DEFAULT_PIN) console.warn('ATTENZIONE: stai usando il PIN predefinito 0000. Cambialo dall\'app (Cambia PIN) o vedi README.');
    else if (auth.pin.length < 6) console.warn('ATTENZIONE: il PIN ha meno di 6 cifre ed è facile da indovinare. Ti consigliamo di allungarlo.');
    if (auth.allowedSubnets.length) console.log(`  Reti accettate: ${auth.allowedSubnets.join(', ')}`);
    if (WAYLAND) {
      console.warn('ATTENZIONE: sessione Wayland. I tasti e la tastiera funzionano solo in una sessione X11 (vedi README).');
    }
  });
}
