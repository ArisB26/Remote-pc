import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

// Esegue un comando in modalità prova come se fossimo sul sistema indicato e restituisce la riga stampata.
function dryRun(platform, code) {
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, PC_REMOTE_DRY_RUN: '1', PC_REMOTE_PLATFORM: platform },
    encoding: 'utf8',
  });
}
const run = (id) => `const m = await import(${JSON.stringify(new URL('../lib/commands.js', import.meta.url).href)}); await m.runCommand(${JSON.stringify(id)});`;
const type = (text, bs) => `const m = await import(${JSON.stringify(new URL('../lib/commands.js', import.meta.url).href)}); await m.typeText(${JSON.stringify(text)}, ${bs});`;

const ids = ['esc', 'enter', 'space', 'left', 'right', 'up', 'down', 'vol-down', 'vol-up', 'mute', 'copy', 'paste', 'alt-f4', 'lock', 'shutdown'];

for (const platform of ['win32', 'darwin', 'linux']) {
  test(`${platform}: tutti i comandi esistono`, () => {
    for (const id of ids) assert.match(dryRun(platform, run(id)), /^\[dry run\] /);
  });
}

test('macOS: comandi principali', () => {
  assert.match(dryRun('darwin', run('esc')), /osascript -e tell application "System Events" to key code 53/);
  assert.match(dryRun('darwin', run('copy')), /keystroke "c" using \{command down\}/);
  assert.match(dryRun('darwin', run('lock')), /keystroke "q" using \{control down, command down\}/);
});

test('Linux: comandi principali e testo come argomento separato', () => {
  assert.match(dryRun('linux', run('alt-f4')), /xdotool key --clearmodifiers alt\+F4/);
  assert.match(dryRun('linux', run('shutdown')), /systemctl poweroff/);
  const out = dryRun('linux', type('ciao; rm -rf ~', 2));
  assert.match(out, /xdotool key --clearmodifiers --repeat 2 BackSpace/);
  assert.match(out, /xdotool type --clearmodifiers --delay 5 -- ciao; rm -rf ~/);
});

test('macOS: il testo non entra nello script', () => {
  const out = dryRun('darwin', type('"; do shell script "x', 0));
  assert.doesNotMatch(out, /do shell script/);
});
