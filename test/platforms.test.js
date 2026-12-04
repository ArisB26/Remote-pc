import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';

// Esegue un comando in modalità prova come se fossimo sul sistema indicato e restituisce la riga stampata.
function dryRun(platform, code) {
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, PC_REMOTE_DRY_RUN: '1', PC_REMOTE_PLATFORM: platform },
    encoding: 'utf8',
  });
}
const run = (id) => `const m = await import(${JSON.stringify(new URL('../programma/lib/commands.js', import.meta.url).href)}); await m.runCommand(${JSON.stringify(id)});`;
const type = (text, bs) => `const m = await import(${JSON.stringify(new URL('../programma/lib/commands.js', import.meta.url).href)}); await m.typeText(${JSON.stringify(text)}, ${bs});`;

const ids = ['esc', 'enter', 'space', 'left', 'right', 'up', 'down', 'vol-down', 'vol-up', 'mute', 'select-all', 'delete', 'os-key', 'cut', 'copy', 'paste', 'undo', 'redo', 'alt-f4', 'lock', 'shutdown'];

for (const platform of ['win32', 'darwin', 'linux']) {
  test(`${platform}: tutti i comandi esistono`, () => {
    for (const id of ids) assert.match(dryRun(platform, run(id)), /^\[dry run\] /);
  });
}

test('macOS: comandi principali', () => {
  assert.match(dryRun('darwin', run('esc')), /osascript -e tell application "System Events" to key code 53/);
  assert.match(dryRun('darwin', run('copy')), /keystroke "c" using \{command down\}/);
  assert.match(dryRun('darwin', run('redo')), /keystroke "z" using \{command down, shift down\}/);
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

const mouse = (body) => `const m = await import(${JSON.stringify(new URL('../programma/lib/mouse.js', import.meta.url).href)}); await m.mouseAction(${JSON.stringify(body)});`;

for (const platform of ['win32', 'darwin', 'linux']) {
  test(`${platform}: mouse (movimento, click, rotellina) e valori non validi`, () => {
    assert.match(dryRun(platform, mouse({ action: 'move', dx: 12.4, dy: -3 })), /mouse: M 12 -3/);
    assert.match(dryRun(platform, mouse({ action: 'left' })), /mouse: L/);
    assert.match(dryRun(platform, mouse({ action: 'right' })), /mouse: R/);
    assert.match(dryRun(platform, mouse({ action: 'scroll', amount: -120 })), /mouse: W -120/);
    for (const bad of [{ action: 'move', dx: '1;x', dy: 0 }, { action: 'move', dx: 99999, dy: 0 }, { action: 'boh' }]) {
      assert.throws(() => dryRun(platform, mouse(bad)));
    }
  });
}

// Se il processo del mouse si chiude subito (es. su Mac senza permesso Accessibilità) o non esiste,
// il server non deve cadere e non deve riavviarlo all'infinito.
for (const [platform, exe] of [['darwin', '/bin/true'], ['win32', '/bin/true'], ['darwin', '/non/esiste']]) {
  test(`${platform}: il mouse non fa cadere il server se il processo muore (${exe})`, { skip: process.platform === 'win32' && 'serve /bin/true' }, () => {
    const code = `
      const m = await import(${JSON.stringify(new URL('../programma/lib/mouse.js', import.meta.url).href)});
      for (let i = 0; i < 200; i += 1) {
        await m.mouseAction({ action: 'move', dx: 1, dy: 1 });
        await new Promise((r) => setTimeout(r, 10));
      }
      console.log('ancora vivo');`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, PC_REMOTE_DRY_RUN: '', PC_REMOTE_PLATFORM: platform, PC_REMOTE_TEST_MOUSE_EXE: exe },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /ancora vivo/);
    // In circa 2 secondi al massimo 3-4 avvii, non uno per movimento.
    const errors = result.stderr.split('\n').filter((l) => /Mouse/.test(l)).length;
    assert.ok(errors <= 8, `${errors} righe di errore:\n${result.stderr}`);
  });
}

test('Seleziona tutto, Canc e tasto del sistema su ogni sistema', () => {
  assert.match(dryRun('win32', run('os-key')), /SendKeys\('\^\{ESC\}'\)/);
  assert.match(dryRun('win32', run('delete')), /SendKeys\('\{DEL\}'\)/);
  assert.match(dryRun('darwin', run('select-all')), /keystroke "a" using \{command down\}/);
  assert.match(dryRun('darwin', run('os-key')), /key code 49 using \{command down\}/);
  assert.match(dryRun('linux', run('os-key')), /xdotool key --clearmodifiers super$/m);
  assert.match(dryRun('linux', run('delete')), /xdotool key --clearmodifiers Delete/);
});
