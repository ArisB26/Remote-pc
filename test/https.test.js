import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.PC_REMOTE_DRY_RUN = '1';
const { createAuth } = await import('../programma/lib/auth.js');
const { loadCertificate } = await import('../programma/lib/cert.js');
const { createSecureServer } = await import('../programma/server.js');

function get(lib, options) {
  return new Promise((resolve, reject) => {
    lib.get(options, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

test('HTTPS con certificato valido per 127.0.0.1, e http:// reindirizzato', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'remote-pc-https-'));
  const tls = loadCertificate(dir, []);
  assert.equal(tls.created, true);
  assert.equal(loadCertificate(dir, []).created, false);
  assert.equal(loadCertificate(dir, ['192.168.1.50']).created, true);

  const current = loadCertificate(dir, ['192.168.1.50']);
  const server = createSecureServer(createAuth(dir), current);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const page = await get(https, { host: '127.0.0.1', port, path: '/', ca: current.cert });
    assert.equal(page.status, 200);
    assert.match(page.body, /<html/);

    const redirect = await get(http, { host: '127.0.0.1', port, path: '/' });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, `https://127.0.0.1:${port}/`);

    const crt = await get(https, { host: '127.0.0.1', port, path: '/certificato.crt', ca: current.cert });
    assert.match(crt.body, /BEGIN CERTIFICATE/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
