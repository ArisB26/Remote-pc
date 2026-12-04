// Certificati HTTPS creati al primo avvio senza programmi esterni:
// - una CA stabile, da installare sul telefono una volta sola, valida solo per la rete locale;
// - il certificato del server, firmato dalla CA, con gli indirizzi del PC: se cambiano, viene rifatto.
import { createHash, createPrivateKey, createPublicKey, createSign, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  // DER vuole la forma più corta: niente zeri iniziali superflui (altrimenti OpenSSL rifiuta
  // il certificato con «illegal padding», circa una volta su 256 per il numero di serie casuale).
  while (bytes.length > 1 && bytes[0] === 0 && !(bytes[1] & 0x80)) bytes = bytes.subarray(1);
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

// Nomi per cui la CA può firmare: solo indirizzi della rete locale e localhost.
// Anche se qualcuno rubasse la chiave della CA, il telefono non accetterebbe certificati per altri siti.
const PERMITTED = [
  ['127.0.0.0', '255.0.0.0'],
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
];
const ipBytes = (ip) => Buffer.from(ip.split('.').map(Number));
const CA_DAYS = 10 * 365;
// 825 giorni: il massimo accettato da iPhone e Mac per i certificati dei siti.
const LEAF_DAYS = 825;
// Il certificato del server viene rifatto quando mancano meno di 30 giorni alla scadenza.
const RENEW_MS = 30 * 24 * 3600 * 1000;

const algorithm = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
const commonName = (text) => seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(text, 'utf8')))));
const CA_NAME = commonName('Remote PC (rete locale)');
const LEAF_NAME = commonName('Remote PC');

function keyId(publicKey) {
  return createHash('sha1').update(publicKey.export({ type: 'spki', format: 'der' })).digest();
}

function buildCertificate({ subject, issuer, publicKey, signingKey, days, extensions }) {
  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(notBefore.getTime() + days * 24 * 3600 * 1000);
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  const tbs = seq(
    tlv(0xa0, integer([2])), // versione 3
    integer(serial),
    algorithm,
    issuer,
    seq(utcTime(notBefore), utcTime(notAfter)),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...extensions)),
  );
  const signature = createSign('SHA256').update(tbs).sign(signingKey);
  return toPem(seq(tbs, algorithm, tlv(0x03, Buffer.concat([Buffer.from([0]), signature]))), 'CERTIFICATE');
}

// CA stabile: si installa una volta sul telefono e può firmare solo certificati per la rete locale.
export function generateCA() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const permitted = [
    ...PERMITTED.map(([ip, mask]) => seq(tlv(0x87, Buffer.concat([ipBytes(ip), ipBytes(mask)])))),
    seq(tlv(0x82, Buffer.from('localhost', 'ascii'))),
  ];
  const cert = buildCertificate({
    subject: CA_NAME,
    issuer: CA_NAME,
    publicKey,
    signingKey: privateKey,
    days: CA_DAYS,
    extensions: [
      extension('2.5.29.19', true, seq(bool(), integer([0]))), // basicConstraints: CA, nessuna CA sotto di lei
      extension('2.5.29.15', true, tlv(0x03, [0x01, 0x06])), // keyUsage: keyCertSign, cRLSign
      extension('2.5.29.14', false, tlv(0x04, keyId(publicKey))), // subjectKeyIdentifier
      extension('2.5.29.30', true, seq(tlv(0xa0, ...permitted))), // nameConstraints: solo rete locale
    ],
  });
  return { cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// Certificato del server, firmato dalla CA, con gli indirizzi attuali del PC.
export function generateLeaf(ca, ips) {
  const caPublic = new X509Certificate(ca.cert).publicKey;
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const altNames = [tlv(0x82, Buffer.from('localhost', 'ascii'))];
  for (const ip of ['127.0.0.1', ...ips]) {
    if (isIPv4(ip)) altNames.push(tlv(0x87, ipBytes(ip)));
  }
  const cert = buildCertificate({
    subject: LEAF_NAME,
    issuer: CA_NAME,
    publicKey,
    signingKey: createPrivateKey(ca.key),
    days: LEAF_DAYS,
    extensions: [
      extension('2.5.29.19', true, seq()), // basicConstraints: non è una CA
      extension('2.5.29.15', true, tlv(0x03, [0x07, 0x80])), // keyUsage: digitalSignature
      extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), // extKeyUsage: serverAuth
      extension('2.5.29.35', false, seq(tlv(0x80, keyId(caPublic)))), // authorityKeyIdentifier
      extension('2.5.29.17', false, seq(...altNames)), // subjectAltName
    ],
  });
  return { cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// Scrive un file leggibile solo dall'utente. Su Windows i permessi Unix vengono ignorati:
// lì la cartella del progetto è protetta dai permessi del profilo utente.
// Scrittura atomica (file temporaneo e poi rename): un arresto a metà non lascia una chiave rotta.
export function writeSecret(file, content) {
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600 });
  // Se il file temporaneo esisteva già, mode non viene applicato: lo si imposta a parte.
  try { chmodSync(temporary, 0o600); } catch { /* file system senza permessi Unix */ }
  renameSync(temporary, file);
}

function writePublic(file, content) {
  writeFileSync(`${file}.tmp`, content);
  renameSync(`${file}.tmp`, file);
}

// Vero se la chiave privata è quella del certificato.
function keyMatches(cert, key) {
  const fromKey = createPublicKey(createPrivateKey(key)).export({ type: 'spki', format: 'der' });
  return fromKey.equals(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }));
}

// Carica la CA da dataDir, o la crea la prima volta (anche nelle installazioni con il vecchio certificato).
function loadCA(dataDir) {
  const certFile = join(dataDir, 'ca.pem');
  const keyFile = join(dataDir, 'ca-key.pem');
  try {
    const ca = { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8') };
    if (new X509Certificate(ca.cert).ca && keyMatches(ca.cert, ca.key)) return { ...ca, created: false };
  } catch {
    // Mancante o illeggibile: si rigenera.
  }
  const ca = generateCA();
  writeSecret(keyFile, ca.key);
  writePublic(certFile, ca.cert);
  return { ...ca, created: true };
}

// Carica il certificato del server da dataDir, o lo crea se manca, se gli indirizzi del PC sono cambiati
// o se sta per scadere. cert contiene il certificato del server seguito dalla CA;
// ca è il certificato da installare sul telefono.
export function loadCertificate(dataDir, ips) {
  const ca = loadCA(dataDir);
  const certFile = join(dataDir, 'cert.pem');
  const keyFile = join(dataDir, 'key.pem');
  const ipsFile = join(dataDir, 'cert-ips.json');
  const wanted = [...ips].sort();
  const result = (leaf, created) => ({ cert: leaf.cert + ca.cert, key: leaf.key, ca: ca.cert, created });
  if (!ca.created) {
    try {
      const saved = JSON.parse(readFileSync(ipsFile, 'utf8'));
      const leaf = { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8') };
      const x509 = new X509Certificate(leaf.cert);
      // Certificato e chiave devono corrispondere, altrimenti il server non parte: in quel caso si rifanno.
      const valid = !x509.ca && x509.verify(new X509Certificate(ca.cert).publicKey) && keyMatches(leaf.cert, leaf.key) &&
        new Date(x509.validTo).getTime() - Date.now() > RENEW_MS;
      if (valid && wanted.every((ip) => saved.includes(ip))) return result(leaf, false);
    } catch {
      // Mancante, illeggibile o nel vecchio formato (certificato autofirmato): si rigenera.
    }
  }
  const leaf = generateLeaf(ca, wanted);
  writeSecret(keyFile, leaf.key);
  writePublic(certFile, leaf.cert);
  writePublic(ipsFile, JSON.stringify(wanted));
  return result(leaf, true);
}
