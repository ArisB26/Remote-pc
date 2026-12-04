// Impostazioni chieste durante l'installazione: nome mostrato in alto nell'app e reti da cui accettare il telefono.
// Uso: node lib/set-name.js            → chiede nel terminale
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { loadConfig, MAX_NAME, randomPin, writePrivateFile } from './auth.js';
import { localSubnets } from './network.js';

const dataDir = process.env.PC_REMOTE_DATA || join(import.meta.dirname, '..', '..', 'data');
const file = join(dataDir, 'config.json');
mkdirSync(dataDir, { recursive: true });
// Prima installazione: PIN casuale di 6 cifre, mostrato alla fine dello script.
const config = existsSync(file) ? loadConfig(file) : { pin: randomPin(), tokens: [] };

const current = config.name || '';
let answer = '';
// Senza terminale interattivo non chiede nulla e tiene le impostazioni attuali.
if (process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const hint = current ? ` (Invio per lasciare «${current}»)` : '';
  answer = (await rl.question(`Nome da mostrare in alto nell'app, es. «PC di Mario»${hint || ` (Invio per usare il nome del computer: ${hostname()})`}: `)).trim();

  // Reti da cui accettare il telefono: chiesto solo la prima volta (poi si cambia in config.json).
  const subnets = localSubnets();
  if (config.allowedSubnets === undefined && subnets.length) {
    console.log(`\nIl PC ora è sulla rete ${subnets.join(', ')}.`);
    console.log('Se è la rete di casa, puoi accettare il telefono solo da lì: su un portatile, al bar o in');
    console.log('università nessuno potrà nemmeno provare il PIN. Se cambi router, va aggiornato (vedi README).');
    const only = (await rl.question('Accettare il telefono solo da questa rete? [S/n]: ')).trim().toLowerCase();
    config.allowedSubnets = only === 'n' || only === 'no' ? [] : subnets;
  }
  rl.close();
}

const name = (answer || current).replace(/[\u0000-\u001f]/g, '').slice(0, MAX_NAME);
// Nessun nome: nell'app compare il nome del computer.
if (name) config.name = name;
else delete config.name;
writePrivateFile(file, JSON.stringify(config, null, 2));
console.log(name ? `Nome impostato: ${name}` : `Nessun nome: verrà mostrato il nome del computer (${hostname()}).`);
if (config.allowedSubnets?.length) console.log(`Reti accettate: ${config.allowedSubnets.join(', ')}`);
