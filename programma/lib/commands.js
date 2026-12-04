import { execFile } from 'node:child_process';
import { join } from 'node:path';

// Comandi diversi per Windows, macOS e Linux. Il codice eseguito è sempre fisso:
// il testo scritto dal telefono arriva come argomento o variabile d'ambiente, mai dentro uno script.
export const PLATFORM = process.env.PC_REMOTE_PLATFORM || process.platform;

const MAX_TYPE = 200;

// ---------- Windows ----------
const system32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const winKey = (expression) => [{
  file: powershell,
  args: ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys(${expression})`],
}];

const windows = {
  esc: winKey("'{ESC}'"),
  enter: winKey("'{ENTER}'"),
  space: winKey("' '"),
  left: winKey("'{LEFT}'"),
  right: winKey("'{RIGHT}'"),
  up: winKey("'{UP}'"),
  down: winKey("'{DOWN}'"),
  'vol-down': winKey('[char]174'),
  'vol-up': winKey('[char]175'),
  mute: winKey('[char]173'),
  'select-all': winKey("'^a'"),
  delete: winKey("'{DEL}'"),
  // SendKeys non può premere il tasto Windows: Ctrl+Esc apre il menu Start, come il tasto Windows.
  'os-key': winKey("'^{ESC}'"),
  cut: winKey("'^x'"),
  copy: winKey("'^c'"),
  paste: winKey("'^v'"),
  undo: winKey("'^z'"),
  redo: winKey("'^y'"),
  'alt-f4': winKey("'%{F4}'"),
  lock: [{ file: join(system32, 'rundll32.exe'), args: ['user32.dll,LockWorkStation'] }],
  // Mai /f e mai /t maggiore di 0: forzerebbero la chiusura, perdendo il lavoro non salvato.
  shutdown: [{ file: join(system32, 'shutdown.exe'), args: ['/s', '/t', '0'] }],
};

function windowsSendKeys(text) {
  let out = '';
  for (const ch of text) {
    if (ch === '\n') out += '{ENTER}';
    else if (ch === '\r') continue;
    else if ('+^%~(){}[]'.includes(ch)) out += `{${ch}}`;
    else out += ch;
  }
  return out;
}

// ---------- macOS ----------
// Richiede il permesso «Accessibilità» per node (Impostazioni di Sistema → Privacy e sicurezza).
const osascript = (...lines) => [{ file: '/usr/bin/osascript', args: lines.flatMap((line) => ['-e', line]) }];
const macKeyCode = (code, modifiers = '') =>
  osascript(`tell application "System Events" to key code ${code}${modifiers ? ` using {${modifiers}}` : ''}`);
const macKeystroke = (key, modifiers) =>
  osascript(`tell application "System Events" to keystroke "${key}" using {${modifiers}}`);

const mac = {
  esc: macKeyCode(53),
  enter: macKeyCode(36),
  space: macKeyCode(49),
  left: macKeyCode(123),
  right: macKeyCode(124),
  down: macKeyCode(125),
  up: macKeyCode(126),
  'vol-down': osascript('set volume output volume ((output volume of (get volume settings)) - 6)'),
  'vol-up': osascript('set volume output volume ((output volume of (get volume settings)) + 6)'),
  mute: osascript('set volume output muted (not (output muted of (get volume settings)))'),
  'select-all': macKeystroke('a', 'command down'),
  // Canc: cancella il carattere a destra (fn+Backspace sulle tastiere Mac).
  delete: macKeyCode(117),
  // Il tasto Cmd da solo non fa nulla: si apre Spotlight (Cmd+Spazio).
  'os-key': macKeyCode(49, 'command down'),
  cut: macKeystroke('x', 'command down'),
  copy: macKeystroke('c', 'command down'),
  paste: macKeystroke('v', 'command down'),
  // Su Mac Ripeti è Cmd+Maiusc+Z (Ctrl+Y non esiste).
  undo: macKeystroke('z', 'command down'),
  redo: macKeystroke('z', 'command down, shift down'),
  // Equivalente di Alt+F4 su Mac: chiude la finestra attiva (Cmd+W).
  'alt-f4': macKeystroke('w', 'command down'),
  lock: macKeystroke('q', 'control down, command down'),
  // Spegnimento normale: i programmi con lavoro non salvato possono chiedere cosa fare.
  shutdown: osascript('tell application "System Events" to shut down'),
};

// ---------- Linux ----------
// Serve una sessione X11 con xdotool installato (su Wayland i tasti non funzionano).
const xdotool = (...keys) => [{ file: 'xdotool', args: ['key', '--clearmodifiers', ...keys] }];

const linux = {
  esc: xdotool('Escape'),
  enter: xdotool('Return'),
  space: xdotool('space'),
  left: xdotool('Left'),
  right: xdotool('Right'),
  up: xdotool('Up'),
  down: xdotool('Down'),
  'vol-down': [{ file: 'pactl', args: ['set-sink-volume', '@DEFAULT_SINK@', '-5%'] }, ...xdotool('XF86AudioLowerVolume')],
  'vol-up': [{ file: 'pactl', args: ['set-sink-volume', '@DEFAULT_SINK@', '+5%'] }, ...xdotool('XF86AudioRaiseVolume')],
  mute: [{ file: 'pactl', args: ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'] }, ...xdotool('XF86AudioMute')],
  'select-all': xdotool('ctrl+a'),
  delete: xdotool('Delete'),
  'os-key': xdotool('super'),
  cut: xdotool('ctrl+x'),
  copy: xdotool('ctrl+c'),
  paste: xdotool('ctrl+v'),
  undo: xdotool('ctrl+z'),
  redo: xdotool('ctrl+y'),
  'alt-f4': xdotool('alt+F4'),
  lock: [
    { file: 'loginctl', args: ['lock-session'] },
    { file: 'xdg-screensaver', args: ['lock'] },
    { file: 'loginctl', args: ['lock-sessions'] },
  ],
  shutdown: [{ file: 'systemctl', args: ['poweroff'] }],
};

const byPlatform = { win32: windows, darwin: mac, linux };
const commands = byPlatform[PLATFORM] ?? {};

export function hasCommand(id) {
  return Object.hasOwn(commands, id);
}

function run(file, args, env) {
  if (process.env.PC_REMOTE_DRY_RUN) {
    console.log(`[dry run] ${file} ${args.join(' ')}`);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000, env: { ...process.env, ...env } },
      (error) => (error ? reject(error) : resolve()));
  });
}

// Prova le alternative in ordine (es. pactl, poi il tasto multimediale) finché una riesce.
async function runFirst(alternatives, env) {
  let lastError;
  for (const { file, args } of alternatives) {
    try {
      return await run(file, args, env);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function runCommand(id) {
  if (!hasCommand(id)) throw new Error(`Comando sconosciuto: ${id}`);
  await runFirst(commands[id]);
}

// Tastiera: cancella `backspaces` caratteri, poi scrive `text` nella finestra attiva.
export async function typeText(text, backspaces) {
  if (typeof text !== 'string' || text.length > MAX_TYPE) throw new Error('Testo non valido');
  if (!Number.isInteger(backspaces) || backspaces < 0 || backspaces > MAX_TYPE) throw new Error('Cancellazioni non valide');
  if (!text && !backspaces) return;

  if (PLATFORM === 'win32') {
    const keys = (backspaces ? `{BS ${backspaces}}` : '') + windowsSendKeys(text);
    if (!keys) return;
    return run(powershell,
      ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).SendKeys($env:PCR_KEYS)'],
      { PCR_KEYS: keys });
  }

  if (PLATFORM === 'darwin') {
    // Il testo è letto dalla variabile d'ambiente; le righe sono separate da Invio.
    const script = [
      'set t to system attribute "PCR_TEXT"',
      'tell application "System Events"',
      `repeat ${backspaces} times`,
      'key code 51',
      'end repeat',
      'set ps to paragraphs of t',
      'repeat with i from 1 to count of ps',
      'if i > 1 then key code 36',
      'keystroke (item i of ps)',
      'end repeat',
      'end tell',
    ];
    return run('/usr/bin/osascript', script.flatMap((line) => ['-e', line]), { PCR_TEXT: text.replace(/\r/g, '') });
  }

  if (PLATFORM === 'linux') {
    if (backspaces) await run('xdotool', ['key', '--clearmodifiers', '--repeat', String(backspaces), 'BackSpace']);
    if (text) await run('xdotool', ['type', '--clearmodifiers', '--delay', '5', '--', text.replace(/\r/g, '')]);
    return;
  }

  throw new Error(`Sistema non supportato: ${PLATFORM}`);
}
