import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { BlockList, isIPv4 } from 'node:net';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createAuth } from './lib/auth.js';
import { hasCommand, runCommand, typeText } from './lib/commands.js';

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
  if (!isStatus && !isCommand && !isType) throw new HttpError(404, 'Pagina non trovata');

  if (!auth.isAuthorized(req.headers.authorization)) {
    throw new HttpError(401, 'Telefono non abbinato');
  }
  if (isStatus) return sendJson(res, 200, { name: hostname() });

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

export function createServer(auth) {
  return http.createServer(async (req, res) => {
    try {
      await handle(req, res, auth);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      sendJson(res, error.status ?? 500, { error: error.status ? error.message : 'Errore interno del PC' });
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PC_REMOTE_PORT) || 8790;
  const auth = createAuth(process.env.PC_REMOTE_DATA || join(import.meta.dirname, 'data'));
  const server = createServer(auth);
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `La porta ${port} è già in uso.` : error);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`PC Remote in ascolto sulla porta ${port}. PIN: ${auth.pin}`);
    if (auth.pin === '0000') console.warn('ATTENZIONE: stai usando il PIN predefinito 0000. Cambialo in data\\config.json (vedi README).');
  });
}
