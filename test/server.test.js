import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
// Obbligatorio: senza, i test chiuderebbero finestre e spegnerebbero il PC.
process.env.PC_REMOTE_DRY_RUN = '1';
// Questi test verificano i comandi di Windows, su qualunque sistema girino.
process.env.PC_REMOTE_PLATFORM = 'win32';

const { createAuth } = await import('../programma/lib/auth.js');
const { hasCommand, runCommand } = await import('../programma/lib/commands.js');
const { createServer, isPrivateAddress } = await import('../programma/server.js');

let dataDir;
let auth;
let server;
let baseUrl;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'pc-remote-test-'));
  auth = createAuth(dataDir);
  server = createServer(auth);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
});

async function request(method, path, { token, body } = {}) {
  const response = await fetch(baseUrl + path, {
    method,
    body,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: response.status, body: await response.json() };
}

function pair(pin) {
  return request('POST', '/api/pair', { body: JSON.stringify({ pin }) });
}

function wrongPin() {
  return auth.pin === '1111' ? '2222' : '1111';
}

async function pairedToken() {
  return (await pair(auth.pin)).body.token;
}

test('abbinamento: il PIN giusto dà un token valido, salvato solo come hash', async () => {
  const { status, body } = await pair(auth.pin);
  assert.equal(status, 200);

  const saved = readFileSync(join(dataDir, 'config.json'), 'utf8');
  const config = JSON.parse(saved);
  assert.match(config.pin, /^\d{6}$/);
  assert.equal(config.tokens.length, 1);
  assert.match(config.tokens[0].hash, /^[0-9a-f]{64}$/);
  assert.ok(!saved.includes(body.token));

  const response = await request('GET', '/api/status', { token: body.token });
  assert.deepEqual(response, { status: 200, body: { name: hostname(), wayland: false, platform: 'win32' } });
});

test('il token e il PIN restano validi dopo un riavvio', async () => {
  const token = await pairedToken();
  const restarted = createAuth(dataDir);
  assert.equal(restarted.pin, auth.pin);
  assert.ok(restarted.isAuthorized(`Bearer ${token}`));
});

test('5 PIN errati bloccano l\'abbinamento per 15 minuti, anche con il PIN giusto', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const token = await pairedToken();

  for (let i = 0; i < 5; i += 1) assert.equal((await pair(wrongPin())).status, 401);
  assert.equal((await pair(auth.pin)).status, 429);
  assert.equal((await request('GET', '/api/status', { token })).status, 200);

  t.mock.timers.tick(15 * 60 * 1000 - 1);
  assert.equal((await pair(auth.pin)).status, 429);
  t.mock.timers.tick(1);
  assert.equal((await pair(auth.pin)).status, 200);
});

test('401 senza token o con un token errato, senza eseguire nulla', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  await pairedToken();
  for (const token of [undefined, 'sbagliato']) {
    assert.equal((await request('GET', '/api/status', { token })).status, 401);
    assert.equal((await request('POST', '/api/commands/shutdown', { token })).status, 401);
    assert.equal((await request('POST', '/api/commands/ignoto', { token })).status, 401);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('404 su comando ignoto', async () => {
  const token = await pairedToken();
  for (const id of ['ignoto', '', 'constructor', '__proto__', 'lock/', 'shutdown%20/f']) {
    const { status, body } = await request('POST', `/api/commands/${id}`, { token });
    assert.equal(status, 404, id);
    assert.equal(typeof body.error, 'string');
  }
  assert.equal(hasCommand('constructor'), false);
  await assert.rejects(runCommand('ignoto'));
});

test('i tre comandi eseguono esattamente la riga prevista', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const token = await pairedToken();
  const expected = {
    'alt-f4': /powershell\.exe .*-Command \(New-Object -ComObject WScript\.Shell\)\.SendKeys\('%\{F4\}'\)$/,
    lock: /rundll32\.exe user32\.dll,LockWorkStation$/,
    shutdown: /shutdown\.exe \/s \/t 0$/,
  };
  for (const [id, line] of Object.entries(expected)) {
    assert.deepEqual(await request('POST', `/api/commands/${id}`, { token }), { status: 200, body: { ok: true } });
    assert.match(log.mock.calls.at(-1).arguments[0], line);
  }
  assert.equal(log.mock.callCount(), 3);
});

test('500 se il comando fallisce', async (t) => {
  const token = await pairedToken();
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {
    throw new Error('guasto simulato');
  });
  const { status, body } = await request('POST', '/api/commands/lock', { token });
  assert.equal(status, 500);
  assert.equal(body.error, 'Comando non riuscito');
});

test('richieste malformate o troppo grandi', async () => {
  for (const body of ['', 'null', '{', '{"pin":12345678}']) {
    assert.equal((await request('POST', '/api/pair', { body })).status, 400, body);
  }
  assert.equal((await pair('1'.repeat(2000))).status, 413);
  const token = await pairedToken();
  assert.equal((await request('POST', '/api/commands/lock', { token, body: 'x'.repeat(2000) })).status, 413);
});

test('nessun file fuori dall\'elenco', async () => {
  for (const path of ['/server.js', '/data/config.json', '/%2e%2e/server.js', '/..%5cserver.js', '/constructor']) {
    assert.equal((await request('GET', path)).status, 404, path);
  }
});

test('solo indirizzi privati', () => {
  for (const address of ['127.0.0.1', '192.168.1.20', '10.2.0.2', '172.31.0.1', '::ffff:192.168.1.20']) {
    assert.ok(isPrivateAddress(address), address);
  }
  for (const address of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', undefined]) {
    assert.ok(!isPrivateAddress(address), String(address));
  }
});

test('una configurazione danneggiata dà un errore chiaro e non viene sovrascritta', () => {
  const file = join(dataDir, 'config.json');
  for (const content of ['', '{}', '{"pin":"","tokenHashes":[]}', '{"pin":"123456789","tokens":[]}', '{"pin":"12a4","tokens":[]}']) {
    writeFileSync(file, content);
    assert.throws(() => createAuth(dataDir), /Configurazione non valida/);
    assert.equal(readFileSync(file, 'utf8'), content);
  }
});

test('il nome in alto è quello scelto da chi installa', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'remote-pc-name-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ pin: '0000', tokenHashes: [], name: 'PC di Mario' }));
  assert.equal(createAuth(dir).name, 'PC di Mario');
  rmSync(dir, { recursive: true, force: true });
});
