// Imposta il nome mostrato in alto nell'app (usato dagli script di installazione).
// Uso: node lib/set-name.js            → chiede il nome nel terminale
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { DEFAULT_PIN, MAX_NAME } from './auth.js';

const dataDir = process.env.PC_REMOTE_DATA || join(import.meta.dirname, '..', 'data');
const file = join(dataDir, 'config.json');
mkdirSync(dataDir, { recursive: true });
const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { pin: DEFAULT_PIN, tokenHashes: [] };

const current = config.name || '';
let answer = '';
// Senza terminale interattivo non chiede nulla e tiene il nome attuale.
if (process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const hint = current ? ` (Invio per lasciare «${current}»)` : '';
  answer = (await rl.question(`Nome da mostrare in alto nell'app, es. «PC di Mario»${hint || ` (Invio per usare il nome del computer: ${hostname()})`}: `)).trim();
  rl.close();
}

const name = (answer || current).replace(/[\u0000-\u001f]/g, '').slice(0, MAX_NAME);
// Nessun nome: nell'app compare il nome del computer.
if (name) config.name = name;
else delete config.name;
writeFileSync(`${file}.tmp`, JSON.stringify(config, null, 2));
renameSync(`${file}.tmp`, file);
console.log(name ? `Nome impostato: ${name}` : `Nessun nome: verrà mostrato il nome del computer (${hostname()}).`);
