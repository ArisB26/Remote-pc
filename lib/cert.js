// Certificato HTTPS autofirmato, creato al primo avvio senza programmi esterni.
// Contiene gli indirizzi del PC: se cambiano, viene rigenerato.
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';

// --- Codifica DER minima (ASN.1) ---
function length(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  for (; n > 0; n >>= 8) bytes.unshift(n & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function tlv(tag, ...parts) {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
}
const seq = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
const bool = () => tlv(0x01, [0xff]);
function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number);
  const out = [40 * a + b];
  for (let value of rest) {
    const bytes = [value & 0x7f];
    for (value >>= 7; value > 0; value >>= 7) bytes.unshift((value & 0x7f) | 0x80);
    out.push(...bytes);
  }
  return tlv(0x06, out);
}
function integer(buffer) {
  let bytes = Buffer.from(buffer);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return tlv(0x02, bytes);
}
function utcTime(date) {
  const text = date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';
  return tlv(0x17, Buffer.from(text, 'ascii'));
}
function extension(id, critical, value) {
  return critical ? seq(oid(id), bool(), tlv(0x04, value)) : seq(oid(id), tlv(0x04, value));
}

function toPem(der, label) {
  const lines = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

export function generateCertificate(ips) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const algorithm = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const name = seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('Remote PC', 'utf8')))));
  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  // 825 giorni: il massimo accettato da iPhone e Mac per i certificati installati a mano.
  const notAfter = new Date(notBefore.getTime() + 825 * 24 * 3600 * 1000);
  const serial = randomBytes(16);
  serial[0] &= 0x7f;

  const altNames = [tlv(0x82, Buffer.from('localhost', 'ascii'))];
  for (const ip of ['127.0.0.1', ...ips]) {
    if (isIPv4(ip)) altNames.push(tlv(0x87, Buffer.from(ip.split('.').map(Number))));
  }

  const extensions = tlv(0xa3, seq(
    extension('2.5.29.19', true, seq(bool())), // basicConstraints: CA (serve per poterlo installare come attendibile)
    extension('2.5.29.15', true, tlv(0x03, [0x02, 0x84])), // keyUsage: digitalSignature, keyCertSign
    extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), // extKeyUsage: serverAuth
    extension('2.5.29.17', false, seq(...altNames)), // subjectAltName
  ));

  const tbs = seq(
    tlv(0xa0, integer([2])), // versione 3
    integer(serial),
    algorithm,
    name,
    seq(utcTime(notBefore), utcTime(notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  );
  const signature = createSign('SHA256').update(tbs).sign(privateKey);
  const certificate = seq(tbs, algorithm, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));

  return {
    cert: toPem(certificate, 'CERTIFICATE'),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

// Carica il certificato da dataDir, o lo crea se manca o se gli indirizzi del PC sono cambiati.
export function loadCertificate(dataDir, ips) {
  const certFile = join(dataDir, 'cert.pem');
  const keyFile = join(dataDir, 'key.pem');
  const ipsFile = join(dataDir, 'cert-ips.json');
  const wanted = [...ips].sort();
  try {
    const saved = JSON.parse(readFileSync(ipsFile, 'utf8'));
    if (existsSync(certFile) && existsSync(keyFile) && wanted.every((ip) => saved.includes(ip))) {
      return { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8'), created: false };
    }
  } catch {
    // Mancante o illeggibile: si rigenera.
  }
  const { cert, key } = generateCertificate(wanted);
  writeFileSync(keyFile, key, { mode: 0o600 });
  writeFileSync(certFile, cert);
  writeFileSync(ipsFile, JSON.stringify(wanted));
  return { cert, key, created: true };
}
