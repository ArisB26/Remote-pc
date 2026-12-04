import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
// Obbligatorio: senza, i test eseguirebbero davvero i comandi.
process.env.PC_REMOTE_DRY_RUN = '1';

const { createAuth } = await import('../programma/lib/auth.js');
const { generateLeaf, loadCertificate } = await import('../programma/lib/cert.js');
const { createServer, isAllowedAddress, isLocalHost } = await import('../programma/server.js');

let dataDir;
beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'remote-pc-sicurezza-')); });
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const HOUR = 3600 * 1000;
const wrong = (auth) => (auth.pin === '1' ? '2' : '1');
const bearer = (token) => `Bearer ${token}`;

// ---------- P1: certificati ----------

test('certificato: CA con nameConstraints e certificato del server firmato da lei', () => {
  const tls = loadCertificate(dataDir, ['192.168.1.50']);
  const ca = new X509Certificate(tls.ca);
  const leaf = new X509Certificate(tls.cert);
  assert.equal(ca.ca, true);
  assert.equal(leaf.ca, false);
  assert.ok(leaf.verify(ca.publicKey));
  assert.ok(leaf.checkIssued(ca));
  assert.match(leaf.subjectAltName, /IP Address:192\.168\.1\.50/);
  assert.match(leaf.subjectAltName, /DNS:localhost/);
  // OID 2.5.29.30 (nameConstraints) codificato: 06 03 55 1d 1e, seguito da «critica».
  assert.ok(ca.raw.includes(Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x1e, 0x01, 0x01, 0xff])));
  assert.ok(!leaf.raw.includes(Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x1e])));
  // La foglia dura al massimo 825 giorni.
  const days = (new Date(leaf.validTo) - new Date(leaf.validFrom)) / (24 * HOUR);
  assert.ok(days <= 825, String(days));
});

test('certificato: la CA resta la stessa quando cambia l\'IP, la foglia no', () => {
  const first = loadCertificate(dataDir, ['192.168.1.50']);
  const second = loadCertificate(dataDir, ['192.168.1.77']);
  assert.equal(second.created, true);
  assert.equal(second.ca, first.ca);
  assert.notEqual(second.cert, first.cert);
  assert.equal(loadCertificate(dataDir, ['192.168.1.77']).created, false);
});

test('certificato: le installazioni con il vecchio certificato autofirmato passano alla CA', () => {
  // Vecchio formato: solo cert.pem/key.pem, senza CA.
  const old = loadCertificate(mkdtempSync(join(tmpdir(), 'vecchio-')), []);
  writeFileSync(join(dataDir, 'cert.pem'), old.ca);
  writeFileSync(join(dataDir, 'key.pem'), 'chiave vecchia');
  writeFileSync(join(dataDir, 'cert-ips.json'), '[]');
  const tls = loadCertificate(dataDir, []);
  assert.equal(tls.created, true);
  assert.ok(new X509Certificate(tls.cert).verify(new X509Certificate(tls.ca).publicKey));
});

test('certificato: /certificato.crt dà solo la CA', async () => {
  const tls = loadCertificate(dataDir, []);
  const { createSecureServer } = await import('../programma/server.js');
  const server = createSecureServer(createAuth(dataDir), tls);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const https = await import('node:https');
    const body = await new Promise((resolve, reject) => {
      https.get({ host: '127.0.0.1', port: server.address().port, path: '/certificato.crt', ca: tls.ca }, (res) => {
        let text = '';
        res.on('data', (d) => { text += d; });
        res.on('end', () => resolve(text));
      }).on('error', reject);
    });
    assert.equal(body, tls.ca);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('certificato: la CA non vale per indirizzi pubblici', async () => {
  const tls = loadCertificate(dataDir, []);
  const ca = { cert: tls.ca, key: readFileSync(join(dataDir, 'ca-key.pem'), 'utf8') };
  const bad = generateLeaf(ca, ['8.8.8.8']);
  // Il certificato è firmato, ma il controllo TLS lo rifiuta per i vincoli della CA.
  const https = await import('node:https');
  const server = https.createServer({ cert: bad.cert + tls.ca, key: bad.key }, (req, res) => res.end('ok'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(new Promise((resolve, reject) => {
      https.get({ host: '127.0.0.1', port: server.address().port, ca: tls.ca, servername: '8.8.8.8',
        checkServerIdentity: () => undefined }, resolve).on('error', reject);
    }), /subtree|constraint/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ---------- P2: PIN ----------

test('PIN: alla prima installazione è casuale, di 6 cifre', () => {
  const pins = new Set();
  for (let i = 0; i < 5; i += 1) {
    const dir = mkdtempSync(join(tmpdir(), 'pin-'));
    const { pin } = createAuth(dir);
    assert.match(pin, /^\d{6}$/);
    pins.add(pin);
    rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(pins.size > 1);
});

test('PIN: le vecchie installazioni con 0000 continuano a funzionare', () => {
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ pin: '0000', tokenHashes: [] }));
  const auth = createAuth(dataDir);
  assert.equal(auth.pin, '0000');
  assert.ok(auth.pair('0000', '192.168.1.2'));
});

test('PIN: si può cambiare con un PIN da 1 a 8 cifre, e i telefoni devono rimetterlo', () => {
  const auth = createAuth(dataDir);
  const token = auth.pair(auth.pin, '192.168.1.2');
  for (const bad of ['', '123456789', '12a4', ' 1234']) assert.equal(auth.changePin(auth.pin, bad), 'invalid', bad);
  assert.equal(auth.changePin(wrong(auth), '7'), 'wrong');
  assert.equal(auth.changePin(auth.pin, '7'), 'ok');
  assert.equal(auth.pin, '7');
  assert.equal(auth.isAuthorized(bearer(token)), false);
  assert.equal(createAuth(dataDir).pin, '7');
  assert.equal(auth.changePin('7', '12345678'), 'ok');
});

test('blocco: raddoppia a ogni serie di 5 errori e resiste al riavvio', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const ip = '192.168.1.66';
  let auth = createAuth(dataDir);
  for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), ip);
  assert.equal(auth.blockedFor(ip), 15 * 60 * 1000);

  // Riavvio: il blocco resta.
  auth = createAuth(dataDir);
  assert.equal(auth.blockedFor(ip), 15 * 60 * 1000);
  assert.equal(auth.pair(auth.pin, ip), null);

  t.mock.timers.tick(15 * 60 * 1000);
  for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), ip);
  assert.equal(auth.blockedFor(ip), 30 * 60 * 1000);

  // Il tetto è 24 ore.
  for (let round = 0; round < 10; round += 1) {
    t.mock.timers.tick(auth.blockedFor(ip));
    for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), ip);
  }
  assert.equal(auth.blockedFor(ip), 24 * HOUR);
});

// ---------- P3: blocco per indirizzo e limite globale ----------

test('blocco: un indirizzo bloccato non blocca gli altri', () => {
  const auth = createAuth(dataDir);
  for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), '192.168.1.66');
  assert.ok(auth.blockedFor('192.168.1.66') > 0);
  assert.equal(auth.blockedFor('192.168.1.10'), 0);
  assert.ok(auth.pair(auth.pin, '192.168.1.10'));
});

test('blocco: oltre 50 errori in un\'ora da tutta la rete si ferma tutto', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const auth = createAuth(dataDir);
  // Un indirizzo diverso a ogni tentativo, come chi cambia IP per aggirare il blocco.
  for (let i = 0; i < 50; i += 1) auth.pair(wrong(auth), `10.0.${i}.1`);
  assert.ok(auth.blockedFor('10.9.9.9') > 0);
  assert.equal(auth.pair(auth.pin, '10.9.9.9'), null);
  t.mock.timers.tick(HOUR);
  assert.ok(auth.pair(auth.pin, '10.9.9.9'));
});

test('blocco: il codice di recupero entra anche se l\'indirizzo è bloccato', () => {
  const auth = createAuth(dataDir);
  const ip = '192.168.1.66';
  for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), ip);
  assert.equal(auth.pair(auth.pin, ip), null);
  const code = /(\d{8})/.exec(readFileSync(join(dataDir, 'codice-recupero.txt'), 'utf8'))[1];
  assert.ok(auth.pair(code, ip));
  assert.equal(auth.blockedFor(ip), 0);
});

// ---------- P4: token ----------

test('token: scade dopo 12 ore senza uso', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const auth = createAuth(dataDir);
  const token = auth.pair(auth.pin, '192.168.1.2');
  t.mock.timers.tick(11 * HOUR);
  assert.ok(auth.isAuthorized(bearer(token)));
  t.mock.timers.tick(11 * HOUR);
  assert.ok(auth.isAuthorized(bearer(token)), 'usato da meno di 12 ore');
  t.mock.timers.tick(12 * HOUR + 1);
  assert.equal(auth.isAuthorized(bearer(token)), false);
});

test('token: al massimo 20, si toglie il meno usato', () => {
  const auth = createAuth(dataDir);
  const tokens = [];
  for (let i = 0; i < 21; i += 1) tokens.push(auth.pair(auth.pin, '192.168.1.2'));
  const saved = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
  assert.equal(saved.tokens.length, 20);
  assert.ok(auth.isAuthorized(bearer(tokens.at(-1))));
  assert.equal(tokens.filter((tk) => auth.isAuthorized(bearer(tk))).length, 20);
});

test('token: «Esci» lo cancella dal PC', () => {
  const auth = createAuth(dataDir);
  const token = auth.pair(auth.pin, '192.168.1.2');
  const other = auth.pair(auth.pin, '192.168.1.3');
  assert.equal(auth.logout(bearer(token)), true);
  assert.equal(auth.isAuthorized(bearer(token)), false);
  assert.ok(auth.isAuthorized(bearer(other)));
  assert.equal(createAuth(dataDir).isAuthorized(bearer(token)), false);
});

test('token: il vecchio formato (tokenHashes) viene convertito senza perdere gli abbinamenti', () => {
  const auth = createAuth(dataDir);
  const token = auth.pair(auth.pin, '192.168.1.2');
  const saved = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ pin: saved.pin, tokenHashes: saved.tokens.map((x) => x.hash) }));
  assert.ok(createAuth(dataDir).isAuthorized(bearer(token)));
  const migrated = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
  assert.equal(migrated.tokenHashes, undefined);
  assert.equal(migrated.tokens.length, 1);
});

// ---------- P5: reti consentite ----------

test('reti: con allowedSubnets un IP privato fuori dalla rete viene rifiutato', () => {
  const subnets = ['192.168.1.0/24'];
  assert.ok(isAllowedAddress('192.168.1.40', subnets));
  assert.ok(isAllowedAddress('::ffff:192.168.1.40', subnets));
  assert.ok(isAllowedAddress('127.0.0.1', subnets));
  assert.equal(isAllowedAddress('192.168.2.40', subnets), false);
  assert.equal(isAllowedAddress('10.0.0.5', subnets), false);
  assert.equal(isAllowedAddress('8.8.8.8', []), false);
  // Vuoto: tutte le reti private, come prima.
  assert.ok(isAllowedAddress('10.0.0.5', []));
});

// ---------- P6: permessi dei file ----------

test('file con segreti leggibili solo dall\'utente', { skip: process.platform === 'win32' && 'su Windows i permessi Unix non esistono' }, () => {
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ pin: '123456', tokenHashes: [] }), { mode: 0o644 });
  writeFileSync(join(dataDir, 'codice-recupero.txt'), 'Codice di recupero Remote PC: 12345678', { mode: 0o644 });
  const auth = createAuth(dataDir);
  auth.pair('0', '192.168.1.2');
  loadCertificate(dataDir, []);
  for (const name of ['config.json', 'codice-recupero.txt', 'tentativi.json', 'key.pem', 'ca-key.pem']) {
    assert.equal(statSync(join(dataDir, name)).mode & 0o777, 0o600, name);
  }
});

// ---------- Server: logout, cambio PIN, Host, header ----------

async function withServer(fn) {
  const auth = createAuth(dataDir);
  const server = createServer(auth);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const request = (method, path, { token, body, host } = {}) => new Promise((resolve, reject) => {
    const headers = { Host: host ?? `127.0.0.1:${port}` };
    if (token) headers.Authorization = bearer(token);
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text.startsWith('<') ? '{}' : text) : {} }));
    });
    req.on('error', reject);
    req.end(body);
  });
  try {
    await fn({ auth, request });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('server: /api/logout invalida il token', () => withServer(async ({ auth, request }) => {
  const { body } = await request('POST', '/api/pair', { body: JSON.stringify({ pin: auth.pin }) });
  assert.equal((await request('POST', '/api/logout', { token: body.token })).status, 200);
  assert.equal((await request('GET', '/api/status', { token: body.token })).status, 401);
  assert.equal((await request('POST', '/api/logout')).status, 401);
}));

test('server: /api/pin cambia il PIN solo con quello attuale giusto', () => withServer(async ({ auth, request }) => {
  const old = auth.pin;
  const { body } = await request('POST', '/api/pair', { body: JSON.stringify({ pin: old }) });
  const change = (current, next) => request('POST', '/api/pin', { token: body.token, body: JSON.stringify({ current, next }) });
  assert.equal((await change(old, 'abc')).status, 400);
  assert.equal((await change(wrong(auth), '4242')).status, 403);
  assert.equal((await change(old, '4242')).status, 200);
  assert.equal(auth.pin, '4242');
  assert.equal((await request('GET', '/api/status', { token: body.token })).status, 401);
}));

test('server: il blocco risponde con il tempo di attesa', () => withServer(async ({ auth, request }) => {
  for (let i = 0; i < 5; i += 1) await request('POST', '/api/pair', { body: JSON.stringify({ pin: wrong(auth) }) });
  const blocked = await request('POST', '/api/pair', { body: JSON.stringify({ pin: auth.pin }) });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /15 minuti/);
}));

test('server: richieste con un Host esterno rifiutate (DNS rebinding)', () => withServer(async ({ request }) => {
  assert.equal((await request('GET', '/', { host: 'sito-cattivo.example' })).status, 403);
  assert.equal((await request('GET', '/', { host: 'localhost:8790' })).status, 200);
  for (const host of ['localhost', '127.0.0.1:8790', '192.168.1.5:8790', '10.0.0.2']) assert.ok(isLocalHost(host), host);
  for (const host of ['', 'example.com', '8.8.8.8', 'localhost.example.com']) assert.ok(!isLocalHost(host), host);
}));

test('server: pagine con Content-Security-Policy e Referrer-Policy', () => withServer(async ({ request }) => {
  const page = await request('GET', '/');
  assert.match(page.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
}));

// ---------- Revisione 2 ----------

test('blocco: il PIN giusto durante il blocco non allunga il blocco né conta come errore', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const ip = '192.168.1.66';
  const auth = createAuth(dataDir);
  for (let i = 0; i < 5; i += 1) auth.pair(wrong(auth), ip);
  const before = auth.blockedFor(ip);
  const attempts = () => JSON.parse(readFileSync(join(dataDir, 'tentativi.json'), 'utf8'));
  const globalBefore = attempts().global.length;
  for (let i = 0; i < 10; i += 1) assert.equal(auth.pair(auth.pin, ip), null);
  assert.equal(auth.blockedFor(ip), before);
  assert.equal(attempts().global.length, globalBefore);
  assert.equal(attempts().ips[ip].wrong, 0);
  // Finito il blocco, il PIN giusto funziona al primo colpo.
  t.mock.timers.tick(before);
  assert.ok(auth.pair(auth.pin, ip));
});

test('blocco per tutti: il codice di recupero funziona, ma al massimo 3 volte all\'ora', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const auth = createAuth(dataDir);
  for (let i = 0; i < 50; i += 1) auth.pair(wrong(auth), `10.0.${i}.1`);
  const code = () => /(\d{8})/.exec(readFileSync(join(dataDir, 'codice-recupero.txt'), 'utf8'))[1];
  assert.equal(auth.pair(auth.pin, '192.168.1.2'), null);
  // Il codice giusto entra subito.
  assert.ok(auth.pair(code(), '192.168.1.2'));
  // Due codici sbagliati, poi il limite: anche quello giusto viene rifiutato fino allo scadere dell'ora.
  assert.equal(auth.pair('11111111', '192.168.1.3'), null);
  assert.equal(auth.pair('22222222', '192.168.1.4'), null);
  assert.equal(auth.pair(code(), '192.168.1.2'), null);
  t.mock.timers.tick(HOUR);
  assert.ok(auth.pair(auth.pin, '192.168.1.2'));
});

test('certificato: se chiave e certificato non corrispondono vengono rifatti', () => {
  const first = loadCertificate(dataDir, ['192.168.1.50']);
  const other = loadCertificate(mkdtempSync(join(tmpdir(), 'altra-')), ['192.168.1.50']);
  writeFileSync(join(dataDir, 'key.pem'), other.key);
  const fixed = loadCertificate(dataDir, ['192.168.1.50']);
  assert.equal(fixed.created, true);
  assert.equal(fixed.ca, first.ca);
  assert.notEqual(fixed.key, other.key);
  // Anche una CA con la chiave sbagliata viene rifatta.
  writeFileSync(join(dataDir, 'ca-key.pem'), other.key);
  assert.notEqual(loadCertificate(dataDir, ['192.168.1.50']).ca, first.ca);
  // Nessun file temporaneo lasciato in giro.
  assert.deepEqual(readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), []);
});

test('certificato: numeri di serie sempre codificati correttamente', () => {
  for (let i = 0; i < 300; i += 1) new X509Certificate(generateLeaf({ ...loadCertificate(dataDir, []), cert: readFileSync(join(dataDir, 'ca.pem'), 'utf8'), key: readFileSync(join(dataDir, 'ca-key.pem'), 'utf8') }, []).cert);
});

test('codice-recupero.txt spiega come riaccendere il server', () => {
  createAuth(dataDir);
  const text = readFileSync(join(dataDir, 'codice-recupero.txt'), 'utf8');
  assert.match(text, /In caso di spegnimento del server/);
});

// ---------- Schermo del PC ----------

test('schermo: elenco dei monitor e immagini solo con il telefono abbinato', () => withServer(async ({ auth, request }) => {
  assert.equal((await request('GET', '/api/screens')).status, 401);
  assert.equal((await request('GET', '/api/screen?id=0')).status, 401);
  const { body } = await request('POST', '/api/pair', { body: JSON.stringify({ pin: auth.pin }) });
  const list = await request('GET', '/api/screens', { token: body.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.screens.length, 2);
  // Non serve dare al telefono la posizione dei monitor, solo misure e numero.
  assert.deepEqual(Object.keys(list.body.screens[0]).sort(), ['height', 'id', 'primary', 'width']);
}));

test('schermo: l\'immagine è un JPEG, monitor inesistenti o non validi rifiutati', async () => {
  const auth = createAuth(dataDir);
  const server = createServer(auth);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const token = auth.pair(auth.pin, '127.0.0.1');
    const get = (id) => fetch(`${base}/api/screen?id=${id}`, { headers: { Authorization: bearer(token) } });
    const ok = await get(0);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/jpeg');
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    const bytes = Buffer.from(await ok.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]);
    assert.equal((await get(5)).status, 404);
    for (const bad of ['-1', '1.5', 'abc', '99999']) assert.ok([400, 404].includes((await get(bad)).status), bad);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('schermo: «Tocca per cliccare» clicca nel punto giusto del monitor', () => withServer(async ({ auth, request }) => {
  const log = [];
  const original = console.log;
  console.log = (line) => log.push(String(line));
  try {
    const { body } = await request('POST', '/api/pair', { body: JSON.stringify({ pin: auth.pin }) });
    const click = (data) => request('POST', '/api/mouse', { token: body.token, body: JSON.stringify({ action: 'click-at', ...data }) });
    // Secondo monitor (1280×1024 a destra del primo), punto centrale.
    assert.equal((await click({ screen: 1, x: 0.5, y: 0.5 })).status, 200);
    assert.ok(log.includes('[dry run] mouse: A 2560 512'), log.join('\n'));
    assert.ok(log.includes('[dry run] mouse: L'));
    for (const bad of [{ screen: 0, x: 2, y: 0 }, { screen: 0, x: '0.5', y: 0.5 }, { screen: 7, x: 0, y: 0 }, { screen: 'a', x: 0, y: 0 }]) {
      assert.equal((await click(bad)).status, 400, JSON.stringify(bad));
    }
  } finally {
    console.log = original;
  }
}));
