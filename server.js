import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
const { BlockList, isIPv4 } = net;
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createAuth } from './lib/auth.js';
import { hasCommand, PLATFORM, runCommand, typeText } from './lib/commands.js';
import { loadCertificate } from './lib/cert.js';
import { mouseAction } from './lib/mouse.js';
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
  });
  res.end(content);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Oltre il limite i dati vengono scartati, così il client riceve comunque la risposta.
      if (size > MAX_BODY_BYTES) reject(new HttpError(413, 'Richiesta troppo grande'));
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readPin(req) {
  const body = await readBody(req);
  let pin;
  try {
    pin = JSON.parse(body)?.pin;
  } catch {
    // Gestito sotto, come un PIN mancante.
  }
  if (typeof pin !== 'string') throw new HttpError(400, 'Richiesta non valida');
  return pin;
}

async function handle(req, res, auth) {
  if (!isPrivateAddress(req.socket.remoteAddress)) {
    throw new HttpError(403, 'Accesso consentito solo dalla rete di casa');
  }

  const path = req.url.split('?')[0];

  if (req.method === 'GET' && Object.hasOwn(staticFiles, path)) {
    return sendStatic(res, staticFiles[path]);
  }

  // Certificato pubblico, da installare sul telefono per togliere l'avviso del browser (facoltativo).
  if (req.method === 'GET' && path === '/certificato.crt' && certificate) {
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="RemotePC.crt"',
    });
    return res.end(certificate.cert);
  }

  if (req.method === 'POST' && path === '/api/pair') {
    const pin = await readPin(req);
    if (auth.isBlocked()) throw new HttpError(429, 'Troppi tentativi: riprova tra 15 minuti');
    const token = auth.pair(pin);
    if (!token) throw new HttpError(401, 'PIN errato');
    return sendJson(res, 200, { token });
  }

  const isStatus = req.method === 'GET' && path === '/api/status';
  const isCommand = req.method === 'POST' && path.startsWith(COMMANDS_PATH);
  const isType = req.method === 'POST' && path === '/api/type';
  const isMouse = req.method === 'POST' && path === '/api/mouse';
  if (!isStatus && !isCommand && !isType && !isMouse) throw new HttpError(404, 'Pagina non trovata');

  if (!auth.isAuthorized(req.headers.authorization)) {
    throw new HttpError(401, 'Telefono non abbinato');
  }
  if (isStatus) return sendJson(res, 200, { name: hostname() });

  if (isMouse) {
    let data;
    try { data = JSON.parse(await readBody(req)); } catch { /* gestito sotto */ }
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
    let data;
    try { data = JSON.parse(await readBody(req)); } catch { /* gestito sotto */ }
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
    if (!isPrivateAddress(req.socket.remoteAddress)) {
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

if (import.meta.main) {
  const dataDir = process.env.PC_REMOTE_DATA || join(import.meta.dirname, 'data');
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
    console.log(`Remote PC in ascolto (HTTPS) sulla porta ${PORT}. PIN: ${auth.pin}`);
    for (const ip of localIPs()) console.log(`  Indirizzo: https://${ip}:${PORT}`);
    if (auth.pin === '0000') console.warn('ATTENZIONE: stai usando il PIN predefinito 0000. Cambialo in data/config.json (vedi README).');
    if (PLATFORM === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
      console.warn('ATTENZIONE: sessione Wayland. I tasti e la tastiera funzionano solo in una sessione X11 (vedi README).');
    }
  });
}
