import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { PLATFORM } from './commands.js';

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
}
"@
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split(' ')
  switch ($p[0]) {
    'M' {
      $c = New-Object RemoteMouse+POINT
      [void][RemoteMouse]::GetCursorPos([ref]$c)
      [void][RemoteMouse]::SetCursorPos($c.X + [int]$p[1], $c.Y + [int]$p[2])
    }
    'L' { [RemoteMouse]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero); [RemoteMouse]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero) }
    'R' { [RemoteMouse]::mouse_event(0x08, 0, 0, 0, [UIntPtr]::Zero); [RemoteMouse]::mouse_event(0x10, 0, 0, 0, [UIntPtr]::Zero) }
    'W' { [RemoteMouse]::mouse_event(0x0800, 0, 0, [int]$p[1], [UIntPtr]::Zero) }
  }
}
`;

let windowsChild = null;
function windowsSend(line) {
  if (!windowsChild || windowsChild.exitCode !== null || windowsChild.killed) {
    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    windowsChild = spawn(powershell,
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
    windowsChild.on('error', (error) => { console.error(error); windowsChild = null; });
    windowsChild.on('exit', () => { windowsChild = null; });
  }
  windowsChild.stdin.write(`${line}\n`);
}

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

let macChild = null;
function macSend(line) {
  if (!macChild || macChild.exitCode !== null || macChild.killed) {
    macChild = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], { stdio: ['pipe', 'ignore', 'inherit'] });
    macChild.on('error', (error) => { console.error(error); macChild = null; });
    macChild.on('exit', () => { macChild = null; });
  }
  macChild.stdin.write(`${line}\n`);
}

// ---------- Linux: xdotool (sessione X11) ----------
// Un processo per comando; i movimenti che arrivano mentre uno è in corso vengono sommati
// e inviati insieme, così il cursore non resta indietro rispetto al dito.
function linuxRun(action, a, b) {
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
    console.log(`[dry run] mouse: ${[action, ...(action === 'M' ? [a, b] : action === 'W' ? [a] : [])].join(' ')}`);
    return;
  }
  if (PLATFORM === 'win32') return windowsSend([action, a, b].join(' '));
  // Su Mac la rotellina va in righe (circa 40 unità di Windows per riga).
  if (PLATFORM === 'darwin') return macSend([action, action === 'W' ? Math.round(a / 40) || Math.sign(a) : a, b].join(' '));
  if (PLATFORM === 'linux') return linuxSend(action, a, b);
  throw new Error(`Sistema non supportato: ${PLATFORM}`);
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
