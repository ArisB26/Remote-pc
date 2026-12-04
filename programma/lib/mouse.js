import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { PLATFORM } from './commands.js';
import { getScreen } from './screen.js';

// Mouse: movimento relativo, click sinistro/destro e rotellina.
// Si accettano solo numeri interi e azioni fisse: niente testo dal telefono finisce in uno script.

const MAX_STEP = 2000;

// ---------- Windows: un processo PowerShell resta aperto e riceve righe, così il cursore segue il dito ----------
const WINDOWS_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class RemoteMouse {
  public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
}
"@
# Coordinate in pixel reali, le stesse usate per catturare lo schermo (anche con zoom diversi per monitor).
try { if (-not [RemoteMouse]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) { [void][RemoteMouse]::SetProcessDPIAware() } } catch { [void][RemoteMouse]::SetProcessDPIAware() }
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split(' ')
  switch ($p[0]) {
    'M' {
      $c = New-Object RemoteMouse+POINT
      [void][RemoteMouse]::GetCursorPos([ref]$c)
      [void][RemoteMouse]::SetCursorPos($c.X + [int]$p[1], $c.Y + [int]$p[2])
    }
    'A' { [void][RemoteMouse]::SetCursorPos([int]$p[1], [int]$p[2]) }
    'L' { [RemoteMouse]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero); [RemoteMouse]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero) }
    'R' { [RemoteMouse]::mouse_event(0x08, 0, 0, 0, [UIntPtr]::Zero); [RemoteMouse]::mouse_event(0x10, 0, 0, 0, [UIntPtr]::Zero) }
    'W' { [RemoteMouse]::mouse_event(0x0800, 0, 0, [int]$p[1], [UIntPtr]::Zero) }
  }
}
`;

// Un processo che resta aperto e riceve una riga per comando (Windows e Mac).
// Se si chiude o non parte (es. su Mac manca il permesso Accessibilità), il server non deve cadere:
// gli errori di stdin vengono gestiti e il processo viene riavviato al massimo una volta al secondo.
const RESTART_MS = 1000;
function lineProcess(label, start, hint) {
  let child = null;
  let startedAt = 0;
  let warned = false;
  return (line) => {
    if (!child) {
      const now = Date.now();
      // Riavvio troppo ravvicinato: il comando viene scartato, il prossimo ritenterà.
      if (now - startedAt < RESTART_MS) return;
      startedAt = now;
      const current = start();
      child = current;
      const forget = () => { if (child === current) child = null; };
      current.on('error', (error) => { console.error(`${label}: ${error.message}`); forget(); });
      current.on('exit', (code) => {
        forget();
        // Chiuso subito dopo l'avvio: quasi sempre manca qualcosa sul sistema.
        if (Date.now() - startedAt < 2000 && !warned) {
          warned = true;
          console.error(`${label}: il processo del mouse si è chiuso subito (codice ${code}). ${hint}`);
        }
      });
      current.stdin.on('error', (error) => { console.error(`${label}: ${error.message}`); forget(); });
    }
    if (child.stdin.writable) child.stdin.write(`${line}\n`);
  };
}

// Solo per i test: sostituisce l'eseguibile del mouse, per simulare un processo che si chiude subito.
const TEST_EXE = process.env.PC_REMOTE_TEST_MOUSE_EXE;

const windowsSend = lineProcess('Mouse (Windows)', () => {
  const powershell = TEST_EXE || join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawn(powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
}, 'Controlla che PowerShell funzioni.');

// ---------- macOS: un processo JavaScript for Automation resta aperto e riceve righe, come su Windows ----------
// Usa CoreGraphics (serve il permesso Accessibilità). Avviare osascript a ogni movimento era troppo lento.
const MAC_SCRIPT = `
ObjC.import('Foundation');
ObjC.import('CoreGraphics');
function post(type, point, button) {
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, type, point, button));
}
function handle(p) {
  const at = $.CGEventGetLocation($.CGEventCreate(null));
  switch (p[0]) {
    case 'M':
      post($.kCGEventMouseMoved, $.CGPointMake(at.x + Number(p[1]), at.y + Number(p[2])), $.kCGMouseButtonLeft);
      break;
    case 'A':
      post($.kCGEventMouseMoved, $.CGPointMake(Number(p[1]), Number(p[2])), $.kCGMouseButtonLeft);
      break;
    case 'L':
      post($.kCGEventLeftMouseDown, at, $.kCGMouseButtonLeft);
      post($.kCGEventLeftMouseUp, at, $.kCGMouseButtonLeft);
      break;
    case 'R':
      post($.kCGEventRightMouseDown, at, $.kCGMouseButtonRight);
      post($.kCGEventRightMouseUp, at, $.kCGMouseButtonRight);
      break;
    case 'W':
      $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateScrollWheelEvent2(null, $.kCGScrollEventUnitLine, 1, Number(p[1]), 0, 0));
      break;
  }
}
const input = $.NSFileHandle.fileHandleWithStandardInput;
let buffer = '';
for (;;) {
  const data = input.availableData;
  if (data.length === 0) break;
  buffer += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
  let end;
  while ((end = buffer.indexOf('\\n')) >= 0) {
    handle(buffer.slice(0, end).split(' '));
    buffer = buffer.slice(end + 1);
  }
}
`;

const macSend = lineProcess('Mouse (Mac)', () =>
  spawn(TEST_EXE || '/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], { stdio: ['pipe', 'ignore', 'inherit'] }),
'Manca il permesso Accessibilità per node? Impostazioni di Sistema → Privacy e sicurezza → Accessibilità.');

// ---------- Linux: xdotool (sessione X11) ----------
// Un processo per comando; i movimenti che arrivano mentre uno è in corso vengono sommati
// e inviati insieme, così il cursore non resta indietro rispetto al dito.
function linuxRun(action, a, b) {
  if (action === 'A') return runFile('xdotool', ['mousemove', '--', String(a), String(b)]);
  if (action === 'M') return runFile('xdotool', ['mousemove_relative', '--', String(a), String(b)]);
  if (action === 'L') return runFile('xdotool', ['click', '1']);
  if (action === 'R') return runFile('xdotool', ['click', '3']);
  // Rotellina: 120 = uno scatto; 4 = su, 5 = giù.
  const clicks = Math.max(1, Math.min(20, Math.round(Math.abs(a) / 120)));
  return runFile('xdotool', ['click', '--repeat', String(clicks), a > 0 ? '4' : '5']);
}

const pendingMove = { dx: 0, dy: 0, running: null };
function linuxMove(dx, dy) {
  pendingMove.dx += dx;
  pendingMove.dy += dy;
  if (!pendingMove.running) {
    pendingMove.running = (async () => {
      try {
        while (pendingMove.dx || pendingMove.dy) {
          const x = pendingMove.dx;
          const y = pendingMove.dy;
          pendingMove.dx = 0;
          pendingMove.dy = 0;
          await linuxRun('M', x, y);
        }
      } finally {
        pendingMove.running = null;
      }
    })();
  }
  return pendingMove.running;
}

function linuxSend(action, a, b) {
  return action === 'M' ? linuxMove(a, b) : linuxRun(action, a, b);
}

function runFile(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5_000 }, (error) => (error ? reject(error) : resolve()));
  });
}

async function send(action, a = 0, b = 0) {
  if (process.env.PC_REMOTE_DRY_RUN) {
    console.log(`[dry run] mouse: ${[action, ...(action === 'M' || action === 'A' ? [a, b] : action === 'W' ? [a] : [])].join(' ')}`);
    return;
  }
  if (PLATFORM === 'win32') return windowsSend([action, a, b].join(' '));
  // Su Mac la rotellina va in righe (circa 40 unità di Windows per riga).
  if (PLATFORM === 'darwin') return macSend([action, action === 'W' ? Math.round(a / 40) || Math.sign(a) : a, b].join(' '));
  if (PLATFORM === 'linux') return linuxSend(action, a, b);
  throw new Error(`Sistema non supportato: ${PLATFORM}`);
}

function fraction(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error('Posizione non valida');
  return value;
}

function step(value) {
  if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Movimento non valido');
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || Math.abs(n) > MAX_STEP) throw new Error('Movimento non valido');
  return n;
}

// Restituisce una promessa: su Linux attende la fine del comando; su Windows e Mac la riga viene solo inviata.
export async function mouseAction(data) {
  switch (data?.action) {
    case 'move': {
      const dx = step(data.dx);
      const dy = step(data.dy);
      if (dx || dy) await send('M', dx, dy);
      return;
    }
    // Tocco sull'immagine dello schermo: x e y vanno da 0 a 1 dentro il monitor indicato.
    case 'click-at': {
      const screen = await getScreen(data.screen).catch(() => { throw new Error('Monitor non valido'); });
      const fx = fraction(data.x);
      const fy = fraction(data.y);
      const x = Math.round(screen.x + fx * (screen.width - 1));
      const y = Math.round(screen.y + fy * (screen.height - 1));
      await send('A', x, y);
      return send(data.button === 'right' ? 'R' : 'L');
    }
    case 'left': return send('L');
    case 'right': return send('R');
    case 'scroll': {
      const amount = step(data.amount);
      if (amount) await send('W', amount);
      return;
    }
    default: throw new Error('Azione del mouse non valida');
  }
}
