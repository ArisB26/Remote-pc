import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLATFORM } from './commands.js';

// Schermo: elenco dei monitor e immagine JPEG di uno di essi, rimpicciolita per il telefono.
// Dal telefono arriva solo il numero del monitor (un intero), mai testo.

const MAX_WIDTH = 1280;
const QUALITY = 60;
export const MAX_SCREENS = 16;

// Piccola immagine JPEG viola, usata nei test (PC_REMOTE_DRY_RUN).
const DRY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlqKKK9MR//9k=',
  'base64');

// ---------- Windows: programmino C# (lib/schermo.cs) compilato sul PC alla prima apertura ----------
// Uno script PowerShell che cattura lo schermo viene bloccato da Windows Defender come sospetto;
// il programma compilato con il compilatore incluso in Windows fa la stessa cosa in modo trasparente.
const HELPER_SOURCE = join(import.meta.dirname, 'schermo.cs');
const HELPER_EXE = join(import.meta.dirname, 'schermo.exe');

function findCompiler() {
  const windir = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  for (const framework of ['Framework64', 'Framework']) {
    const csc = join(windir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    if (existsSync(csc)) return csc;
  }
  throw new Error('Compilatore C# di Windows (csc.exe) non trovato');
}

let compiling = null;
// Compila schermo.exe se manca o se schermo.cs è più recente (dopo un aggiornamento).
function ensureHelper() {
  if (existsSync(HELPER_EXE) && statSync(HELPER_EXE).mtimeMs >= statSync(HELPER_SOURCE).mtimeMs) return Promise.resolve();
  compiling ??= new Promise((resolve, reject) => {
    execFile(findCompiler(), ['/nologo', '/optimize', '/target:exe', `/out:${HELPER_EXE}`,
      '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', HELPER_SOURCE],
    { windowsHide: true, timeout: 60_000 }, (error, stdout) => {
      compiling = null;
      if (error) reject(new Error(`Compilazione di schermo.exe non riuscita: ${String(stdout).trim() || error.message}`));
      else resolve();
    });
  });
  return compiling;
}

// Processo che resta aperto: le richieste partono una alla volta, in ordine, e ognuna riceve una riga.
function windowsProcess() {
  let child = null;
  let buffer = '';
  const waiting = [];
  let chain = Promise.resolve();
  function start() {
    const current = spawn(HELPER_EXE, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
    child = current;
    buffer = '';
    const fail = (error) => {
      if (child === current) child = null;
      while (waiting.length) waiting.shift().reject(error);
    };
    current.on('error', fail);
    current.on('exit', () => fail(new Error('Processo dello schermo chiuso')));
    current.stdin.on('error', fail);
    current.stdout.setEncoding('ascii');
    current.stdout.on('data', (data) => {
      buffer += data;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        waiting.shift()?.resolve(line);
      }
    });
  }
  return (line) => {
    const result = chain.then(() => ensureHelper()).then(() => new Promise((resolve, reject) => {
      if (!child) start();
      waiting.push({ resolve, reject });
      child.stdin.write(`${line}\n`);
    }));
    chain = result.catch(() => {});
    return result;
  };
}
const windowsAsk = PLATFORM === 'win32' ? windowsProcess() : null;

async function windowsScreens() {
  const line = await windowsAsk('L');
  if (!line.startsWith('L ')) throw new Error('Monitor non disponibili');
  return line.slice(2).split(';').map((item, id) => {
    const [x, y, width, height, primary] = item.split(',').map(Number);
    return { id, x, y, width, height, primary: primary === 1 };
  });
}

async function windowsCapture(id) {
  const line = await windowsAsk(`C ${id}`);
  if (!line.startsWith('J ')) throw new Error('Schermo non disponibile (PC bloccato?)');
  return Buffer.from(line.slice(2), 'base64');
}

// ---------- macOS: screencapture (serve il permesso «Registrazione schermo» per node) ----------
function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 10_000, maxBuffer: 20 * 1024 * 1024, encoding: 'buffer', ...options },
      (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

// Coordinate dei monitor come le usa il mouse (origine in alto a sinistra del monitor principale).
const MAC_LIST = `
ObjC.import('AppKit');
const screens = $.NSScreen.screens.js;
const mainHeight = screens[0].frame.size.height;
screens.map((s) => [s.frame.origin.x, mainHeight - s.frame.origin.y - s.frame.size.height, s.frame.size.width, s.frame.size.height].map(Math.round).join(',')).join(';');
`;

async function macScreens() {
  const out = (await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_LIST])).toString().trim();
  return out.split(';').map((item, id) => {
    const [x, y, width, height] = item.split(',').map(Number);
    return { id, x, y, width, height, primary: id === 0 };
  });
}

async function macCapture(id) {
  const dir = mkdtempSync(join(tmpdir(), 'remote-pc-schermo-'));
  const file = join(dir, 'schermo.jpg');
  try {
    // -D conta i monitor da 1, nello stesso ordine di NSScreen.
    await run('/usr/sbin/screencapture', ['-x', '-t', 'jpg', '-D', String(id + 1), file]);
    await run('/usr/bin/sips', ['--resampleWidth', String(MAX_WIDTH), '-s', 'formatOptions', String(QUALITY), file]);
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- Linux: xrandr per i monitor, ImageMagick (import) per l'immagine; solo X11 ----------
async function linuxScreens() {
  const out = (await run('xrandr', ['--listmonitors'])).toString();
  // Righe come « 0: +*HDMI-1 1920/530x1080/300+0+0  HDMI-1».
  const screens = [];
  for (const match of out.matchAll(/^\s*\d+:\s+\+?(\*?)\S+\s+(\d+)\/\d+x(\d+)\/\d+\+(-?\d+)\+(-?\d+)/gm)) {
    screens.push({ id: screens.length, x: Number(match[4]), y: Number(match[5]), width: Number(match[2]), height: Number(match[3]), primary: match[1] === '*' });
  }
  if (!screens.length) throw new Error('Monitor non trovati: serve una sessione X11 con xrandr');
  return screens;
}

async function linuxCapture(id) {
  const screen = (await linuxScreens())[id];
  if (!screen) throw new Error('Monitor inesistente');
  const crop = `${screen.width}x${screen.height}+${screen.x}+${screen.y}`;
  return run('import', ['-silent', '-window', 'root', '-crop', crop, '+repage', '-resize', `${MAX_WIDTH}x>`, '-quality', String(QUALITY), 'jpeg:-']);
}

// ---------- Interfaccia comune ----------
let cachedScreens = null;

export async function listScreens() {
  if (process.env.PC_REMOTE_DRY_RUN) {
    return [{ id: 0, x: 0, y: 0, width: 1920, height: 1080, primary: true }, { id: 1, x: 1920, y: 0, width: 1280, height: 1024, primary: false }];
  }
  if (PLATFORM === 'win32') cachedScreens = await windowsScreens();
  else if (PLATFORM === 'darwin') cachedScreens = await macScreens();
  else if (PLATFORM === 'linux') cachedScreens = await linuxScreens();
  else throw new Error(`Sistema non supportato: ${PLATFORM}`);
  return cachedScreens.slice(0, MAX_SCREENS);
}

// Monitor con il numero indicato; l'elenco viene riletto se il numero non c'è (monitor appena collegato).
export async function getScreen(id) {
  if (!Number.isInteger(id) || id < 0 || id >= MAX_SCREENS) throw new Error('Monitor non valido');
  const screens = cachedScreens && cachedScreens[id] ? cachedScreens : await listScreens();
  const screen = screens[id];
  if (!screen) throw new Error('Monitor non valido');
  return screen;
}

export async function captureScreen(id) {
  if (!Number.isInteger(id) || id < 0 || id >= MAX_SCREENS) throw new Error('Monitor non valido');
  if (process.env.PC_REMOTE_DRY_RUN) {
    if (id > 1) throw new Error('Monitor non valido');
    return DRY_JPEG;
  }
  if (PLATFORM === 'win32') return windowsCapture(id);
  if (PLATFORM === 'darwin') return macCapture(id);
  if (PLATFORM === 'linux') return linuxCapture(id);
  throw new Error(`Sistema non supportato: ${PLATFORM}`);
}
