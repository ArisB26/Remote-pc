import { execFile } from 'node:child_process';
import { join } from 'node:path';

// Percorsi assoluti: senza, Windows cercherebbe l'eseguibile prima nella cartella corrente.
const system32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32');

// Tasti inviati alla finestra attiva tramite SendKeys (codice PowerShell fisso, mai dati dal telefono).
function key(expression) {
  return {
    file: join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-Command',
      `(New-Object -ComObject WScript.Shell).SendKeys(${expression})`],
  };
}

const commands = {
  esc: key("'{ESC}'"),
  enter: key("'{ENTER}'"),
  space: key("' '"),
  left: key("'{LEFT}'"),
  right: key("'{RIGHT}'"),
  up: key("'{UP}'"),
  down: key("'{DOWN}'"),
  'vol-down': key('[char]174'),
  'vol-up': key('[char]175'),
  mute: key('[char]173'),
  copy: key("'^c'"),
  paste: key("'^v'"),
  'alt-f4': {
    file: join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "(New-Object -ComObject WScript.Shell).SendKeys('%{F4}')",
    ],
  },
  lock: {
    file: join(system32, 'rundll32.exe'),
    args: ['user32.dll,LockWorkStation'],
  },
  // Mai /f e mai /t maggiore di 0: forzerebbero la chiusura, perdendo il lavoro non salvato.
  shutdown: {
    file: join(system32, 'shutdown.exe'),
    args: ['/s', '/t', '0'],
  },
};

export function hasCommand(id) {
  return Object.hasOwn(commands, id);
}

export async function runCommand(id) {
  if (!hasCommand(id)) throw new Error(`Comando sconosciuto: ${id}`);
  const { file, args } = commands[id];

  if (process.env.PC_REMOTE_DRY_RUN) {
    console.log(`[dry run] ${id}: ${file} ${args.join(' ')}`);
    return;
  }

  await new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

// Tastiera: il testo arriva in una variabile d'ambiente, mai dentro il codice PowerShell.
const MAX_TYPE = 200;
function toSendKeys(text) {
  let out = '';
  for (const ch of text) {
    if (ch === '\n') out += '{ENTER}';
    else if (ch === '\r') continue;
    else if ('+^%~(){}[]'.includes(ch)) out += `{${ch}}`;
    else out += ch;
  }
  return out;
}

export async function typeText(text, backspaces) {
  if (typeof text !== 'string' || text.length > MAX_TYPE) throw new Error('Testo non valido');
  if (!Number.isInteger(backspaces) || backspaces < 0 || backspaces > MAX_TYPE) throw new Error('Cancellazioni non valide');
  const keys = (backspaces ? `{BS ${backspaces}}` : '') + toSendKeys(text);
  if (!keys) return;
  if (process.env.PC_REMOTE_DRY_RUN) {
    console.log(`[dry run] type: ${keys}`);
    return;
  }
  await new Promise((resolve, reject) => {
    execFile(join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).SendKeys($env:PCR_KEYS)'],
      { windowsHide: true, timeout: 15_000, env: { ...process.env, PCR_KEYS: keys } },
      (error) => (error ? reject(error) : resolve()));
  });
}
