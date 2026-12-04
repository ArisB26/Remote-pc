'use strict';

const TOKEN_KEY = 'pcRemoteToken';
// Più lungo dei 15 s di timeout dei comandi lato server
const API_TIMEOUT_MS = 20000;

const $ = (id) => document.getElementById(id);
const pairView = $('pair-view');
const mainView = $('main-view');
const messageEl = $('message');
const titleEl = $('title');
const confirmEl = $('confirm');

let messageTimer = null;
let busy = false;
// Stato della schermata Schermo del PC: dichiarato qui in cima perché anche la schermata
// del PIN, che compare subito all'apertura, ferma lo schermo (stopScreen).
const screenImg = $('screen-img');
let screenOn = false;
let screenId = 0;
let screenUrl = null;
let screenRun = 0;
const MIN_FRAME_MS = 100;

function showMessage(text, kind) {
  clearTimeout(messageTimer);
  messageEl.textContent = text;
  messageEl.className = kind || '';
  messageEl.hidden = !text;
  // L'avviso è sospeso sopra lo schermo: sparisce da solo per non coprire il pulsante Esci.
  if (text) {
    messageTimer = setTimeout(() => { messageEl.hidden = true; }, kind === 'error' ? 8000 : 3000);
  }
}

function showPairing() {
  mainView.hidden = true;
  $('mouse-view').hidden = true;
  $('num-view').hidden = true;
  $('kbd-view').hidden = true;
  $('pin-view').hidden = true;
  stopScreen();
  $('logout').hidden = true;
  pairView.hidden = false;
  titleEl.textContent = 'PC Remote';
  $('pin').focus();
}

function showMain(name) {
  pairView.hidden = true;
  mainView.hidden = false;
  $('kbd-view').hidden = true;
  $('mouse-view').hidden = true;
  $('num-view').hidden = true;
  $('pin-view').hidden = true;
  stopScreen();
  $('logout').hidden = false;
  titleEl.textContent = name || 'PC Remote';
}

function resetToPairing(text) {
  localStorage.removeItem(TOKEN_KEY);
  showPairing();
  showMessage(text || 'Sessione scaduta: abbina di nuovo il telefono.', 'error');
}

async function api(path, options) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...options, headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  let data = {};
  try { data = await res.json(); } catch { /* corpo non JSON */ }
  return { status: res.status, data };
}

// Il telefono non può sapere se il PC è spento, se Remote PC si è fermato o se la rete è diversa: elenca le tre cause.
const NO_REPLY = 'Il PC non risponde. Controlla che il PC sia acceso, che Remote PC sia avviato (il comando è in codice-recupero.txt) e che telefono e PC siano sulla stessa rete.';

// Etichette dei tasti che cambiano con il sistema del PC (Mac usa Cmd al posto di Ctrl).
const OS_KEY = {
  win32: ['⊞ Start', 'Tasto Windows'],
  darwin: ['⌘ Spotlight', 'Cmd+Spazio'],
  linux: ['❖ Super', 'Tasto Super'],
};
function showPlatform(platform) {
  const [label, hint] = OS_KEY[platform] || OS_KEY.win32;
  $('os-key').innerHTML = '';
  $('os-key').append(label, Object.assign(document.createElement('small'), { textContent: hint }));
  if (platform === 'darwin') {
    document.querySelectorAll('[data-command] small').forEach((small) => {
      small.textContent = small.textContent.replace(/^Ctrl\+/, 'Cmd+');
    });
    document.querySelector('[data-command="redo"] small').textContent = 'Cmd+Maiusc+Z';
  }
}

async function checkStatus() {
  if (!localStorage.getItem(TOKEN_KEY)) {
    showPairing();
    return;
  }
  try {
    const { status, data } = await api('/api/status');
    if (status === 401) return resetToPairing();
    if (status === 200) {
      showMain(data.name);
      showPlatform(data.platform);
      // Su Linux con Wayland tasti, tastiera e mouse non funzionano: lo si dice subito.
      showMessage(data.wayland ? 'Il PC usa Wayland: tasti, tastiera e mouse non funzionano. Scegli una sessione X11 all\'accesso (vedi README). Blocca, Spegni e Volume funzionano.' : '', data.wayland ? 'error' : '');
      return;
    }
    showMain();
    showMessage(data.error || 'Errore imprevisto del PC.', 'error');
  } catch {
    showMain();
    showMessage(NO_REPLY, 'error');
  }
}

$('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('pin').value.trim();
  if (!/^\d{1,8}$/.test(pin)) {
    showMessage('Il PIN ha da 1 a 8 cifre.', 'error');
    return;
  }
  const btn = $('pair-btn');
  btn.disabled = true;
  try {
    const { status, data } = await api('/api/pair', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    if (status === 200 && data.token) {
      localStorage.setItem(TOKEN_KEY, data.token);
      $('pin').value = '';
      showMessage('');
      await checkStatus();
    } else if (status === 401) {
      $('pin').value = '';
      showMessage('PIN errato. Riprova.', 'error');
    } else if (status === 429) {
      showMessage(data.error || 'Troppi tentativi sbagliati. Riprova più tardi.', 'error');
    } else {
      showMessage(data.error || 'Abbinamento non riuscito.', 'error');
    }
  } catch {
    showMessage(NO_REPLY, 'error');
  } finally {
    btn.disabled = false;
  }
});

const DONE = {
  esc: 'Esc inviato.',
  enter: 'Invio inviato.',
  space: 'Spazio inviato.',
  left: '← inviato.',
  right: '→ inviato.',
  up: '↑ inviato.',
  down: '↓ inviato.',
  'vol-down': 'Volume giù.',
  'vol-up': 'Volume su.',
  mute: 'Audio on/off.',
  cut: 'Ctrl+X inviato.',
  'select-all': 'Ctrl+A inviato.',
  delete: 'Canc inviato.',
  'os-key': 'Tasto del sistema inviato.',
  copy: 'Ctrl+C inviato.',
  paste: 'Ctrl+V inviato.',
  undo: 'Ctrl+Z inviato.',
  redo: 'Ctrl+Y inviato.',
  'alt-f4': 'Alt+F4 inviato.',
  lock: 'PC bloccato.',
  shutdown: 'Spegnimento in corso.',
};

async function sendCommand(id) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('[data-command]').forEach((b) => { b.disabled = true; });
  let reachable = false;
  try {
    if (id === 'shutdown') {
      // Verifica che il PC risponda prima dell'invio: se fallisce qui, la richiesta non è partita
      const check = await api('/api/status');
      if (check.status === 401) { resetToPairing(); return; }
    }
    reachable = true;
    const { status, data } = await api('/api/commands/' + encodeURIComponent(id), { method: 'POST' });
    if (status === 200) showMessage(DONE[id] || 'Fatto.', 'ok');
    else if (status === 401) resetToPairing();
    else if (status === 404) showMessage('Comando non riconosciuto dal PC.', 'error');
    else showMessage(data.error || 'Il comando è fallito.', 'error');
  } catch {
    if (id === 'shutdown' && reachable) showMessage('Spegnimento probabilmente in corso: il PC ha chiuso la connessione.', 'ok');
    else showMessage(NO_REPLY, 'error');
  } finally {
    busy = false;
    document.querySelectorAll('[data-command]').forEach((b) => { b.disabled = false; });
  }
}

function askShutdown() {
  confirmEl.hidden = false;
  $('confirm-no').focus();
}

function closeConfirm() {
  confirmEl.hidden = true;
}

mainView.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-command]');
  if (!btn) return;
  const id = btn.dataset.command;
  if (id === 'shutdown') askShutdown();
  else sendCommand(id);
});

$('confirm-no').addEventListener('click', closeConfirm);
$('confirm-yes').addEventListener('click', () => {
  closeConfirm();
  sendCommand('shutdown');
});
confirmEl.addEventListener('click', (e) => { if (e.target === confirmEl) closeConfirm(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeConfirm(); });

// Appena si esce dall'app (Home, cambio app, schermo spento o chiusura)
// dimentica la sessione: al ritorno viene richiesto di nuovo il PIN
// Prima di dimenticare il token lo si cancella anche dal PC, così una copia non serve più a nulla.
// keepalive: la richiesta parte anche se la pagina si sta chiudendo (sendBeacon non può mandare il token).
function lockApp() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    fetch('/api/logout', { method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
  }
  localStorage.removeItem(TOKEN_KEY);
  closeConfirm();
  $('pin').value = '';
  showMessage('');
  showPairing();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) lockApp();
});
window.addEventListener('pagehide', lockApp);

checkStatus();

// Pulsante Esci in alto: torna subito alla schermata del PIN
$('logout').addEventListener('click', lockApp);

// --- Tastiera a schermo intero ---
// Il testo scritto viene confrontato con quello precedente: le lettere aggiunte e le
// cancellazioni vengono inviate al PC in ordine, una richiesta alla volta.
const kbdView = $('kbd-view');
const kbdInput = $('kbd-input');
let kbdLast = '';
let kbdQueue = Promise.resolve();

function openKeyboard() {
  mainView.hidden = true;
  $('logout').hidden = true;
  showMessage('');
  kbdView.hidden = false;
  kbdInput.value = '';
  kbdLast = '';
  kbdInput.focus();
}

function closeKeyboard() {
  kbdInput.blur();
  showMain(titleEl.textContent);
}

kbdInput.addEventListener('input', () => {
  const now = kbdInput.value;
  let same = 0;
  while (same < now.length && same < kbdLast.length && now[same] === kbdLast[same]) same += 1;
  const backspaces = [...kbdLast.slice(same)].length;
  const text = now.slice(same);
  kbdLast = now;
  if (!backspaces && !text) return;
  // Testi lunghi (es. incollati) a pezzi, per restare nel limite del PC
  const parts = [];
  for (let i = 0; i < text.length; i += 100) parts.push(text.slice(i, i + 100));
  if (!parts.length) parts.push('');
  parts.forEach((part, i) => sendTyping(part, i === 0 ? Math.min(backspaces, 200) : 0));
});

function sendTyping(text, backspaces) {
  kbdQueue = kbdQueue.then(async () => {
    try {
      const { status } = await api('/api/type', { method: 'POST', body: JSON.stringify({ text, backspaces }) });
      if (status === 401) resetToPairing();
      else if (status !== 200) showMessage('Il PC non ha ricevuto il testo.', 'error');
    } catch {
      showMessage(NO_REPLY, 'error');
    }
  });
}

$('kbd-open').addEventListener('click', openKeyboard);
$('kbd-close').addEventListener('click', closeKeyboard);

// --- Schermate Mouse e Numeri (senza disconnettersi) ---
function openMode(id) {
  mainView.hidden = true;
  $('logout').hidden = true;
  showMessage('');
  $(id).hidden = false;
}
document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => showMain(titleEl.textContent)));
$('mouse-open').addEventListener('click', () => openMode('mouse-view'));
$('num-open').addEventListener('click', () => openMode('num-view'));
$('screen-open').addEventListener('click', () => {
  openMode('screen-view');
  startScreen();
});

// --- Schermo del PC ---
// Una nuova immagine viene chiesta appena arriva la precedente: va veloce quanto il PC riesce.
// Si ferma quando si esce dalla schermata o dall'app, così non consuma rete in sottofondo.

function stopScreen() {
  screenOn = false;
  screenRun += 1;
  $('screen-view').hidden = true;
}

async function startScreen() {
  screenOn = true;
  const run = ++screenRun;
  $('screen-wait').hidden = false;
  $('screen-wait').textContent = 'Caricamento dello schermo…';
  // Linguette dei monitor (solo se ce n'è più di uno).
  try {
    const { status, data } = await api('/api/screens');
    if (status === 401) return resetToPairing();
    const tabs = $('screen-tabs');
    tabs.innerHTML = '';
    const screens = status === 200 ? data.screens : [];
    if (screenId >= screens.length) screenId = 0;
    if (screens.length > 1) {
      screens.forEach((screen, i) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'tab' + (i === screenId ? ' active' : '');
        tab.textContent = `Schermo ${i + 1}` + (screen.primary ? ' ★' : '');
        tab.addEventListener('click', () => {
          screenId = i;
          tabs.querySelectorAll('.tab').forEach((t, j) => t.classList.toggle('active', j === i));
        });
        tabs.append(tab);
      });
    }
  } catch {
    showMessage(NO_REPLY, 'error');
  }
  while (screenOn && run === screenRun && !document.hidden) {
    const started = Date.now();
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      const res = await fetch('/api/screen?id=' + screenId, {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      if (res.status === 401) return resetToPairing();
      if (!res.ok) {
        let error = 'Schermo non disponibile.';
        try { error = (await res.json()).error || error; } catch { /* corpo non JSON */ }
        $('screen-wait').textContent = error;
        $('screen-wait').hidden = false;
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const blob = await res.blob();
      if (run !== screenRun) return;
      const url = URL.createObjectURL(blob);
      screenImg.src = url;
      if (screenUrl) URL.revokeObjectURL(screenUrl);
      screenUrl = url;
      $('screen-wait').hidden = true;
    } catch {
      $('screen-wait').textContent = NO_REPLY;
      $('screen-wait').hidden = false;
      await new Promise((r) => setTimeout(r, 2000));
    }
    const wait = MIN_FRAME_MS - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

// Con «Tocca per cliccare» acceso, un tocco sull'immagine clicca nello stesso punto del PC.
screenImg.addEventListener('click', (e) => {
  if (!$('screen-click').checked) return;
  const box = screenImg.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  const y = (e.clientY - box.top) / box.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  post('/api/mouse', { action: 'click-at', screen: screenId, x, y });
  // Piccolo segno dove si è toccato.
  const dot = document.createElement('span');
  dot.className = 'tap-dot';
  dot.style.left = (e.clientX - $('screen-box').getBoundingClientRect().left) + 'px';
  dot.style.top = (e.clientY - $('screen-box').getBoundingClientRect().top) + 'px';
  $('screen-box').append(dot);
  setTimeout(() => dot.remove(), 500);
});
$('screen-click').addEventListener('change', () => {
  $('screen-hint').textContent = $('screen-click').checked
    ? 'Tocca un punto dell\'immagine: il PC clicca lì.'
    : 'Allarga con due dita per ingrandire.';
});
$('pin-open').addEventListener('click', () => {
  openMode('pin-view');
  $('pin-current').focus();
});

// --- Cambia PIN: dopo il cambio tutti i telefoni devono inserire il nuovo PIN ---
$('pin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const current = $('pin-current').value.trim();
  const next = $('pin-next').value.trim();
  if (!/^\d{1,8}$/.test(next)) {
    showMessage('Il nuovo PIN deve avere da 1 a 8 cifre.', 'error');
    return;
  }
  if (next !== $('pin-repeat').value.trim()) {
    showMessage('I due nuovi PIN non coincidono.', 'error');
    return;
  }
  try {
    const { status, data } = await api('/api/pin', { method: 'POST', body: JSON.stringify({ current, next }) });
    if (status === 200) {
      $('pin-form').reset();
      resetToPairing('PIN cambiato. Inserisci il nuovo PIN.');
      showMessage('PIN cambiato. Inserisci il nuovo PIN.', 'ok');
    } else if (status === 401) {
      resetToPairing();
    } else {
      showMessage(data.error || 'PIN non cambiato.', 'error');
    }
  } catch {
    showMessage(NO_REPLY, 'error');
  }
});

async function post(path, body) {
  try {
    const { status } = await api(path, { method: 'POST', body: JSON.stringify(body) });
    if (status === 401) resetToPairing();
    else if (status !== 200) showMessage('Il PC non ha eseguito il comando.', 'error');
  } catch {
    showMessage(NO_REPLY, 'error');
  }
}

// Touchpad: il movimento si accumula e parte al massimo una richiesta alla volta.
const SPEED = 2;
const pad = $('touchpad');
const pointers = new Map();
let pendingX = 0;
let pendingY = 0;
let pendingScroll = 0;
let sending = false;

async function flushMouse() {
  if (sending) return;
  sending = true;
  while (Math.round(pendingX) || Math.round(pendingY) || Math.round(pendingScroll)) {
    const dx = Math.round(pendingX);
    const dy = Math.round(pendingY);
    const amount = Math.round(pendingScroll);
    pendingX -= dx;
    pendingY -= dy;
    pendingScroll -= amount;
    if (amount) await post('/api/mouse', { action: 'scroll', amount: Math.max(-2000, Math.min(2000, amount)) });
    if (dx || dy) {
      await post('/api/mouse', {
        action: 'move',
        dx: Math.max(-2000, Math.min(2000, dx)),
        dy: Math.max(-2000, Math.min(2000, dy)),
      });
    }
  }
  sending = false;
}

// Scorrimento a due dita: si usa il punto medio delle dita e si inviano scatti interi
// della rotellina (120), che funzionano in tutti i programmi.
const SCROLL_SPEED = 6;
let scrollAcc = 0;
let twoFingers = false; // dopo uno scorrimento il cursore resta fermo finché non si alzano tutte le dita

function centerY() {
  let sum = 0;
  for (const p of pointers.values()) sum += p.y;
  return sum / pointers.size;
}

pad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size >= 2) { twoFingers = true; scrollAcc = 0; }
});
pad.addEventListener('pointermove', (e) => {
  const last = pointers.get(e.pointerId);
  if (!last) return;
  e.preventDefault();
  const before = centerY();
  const dx = e.clientX - last.x;
  const dy = e.clientY - last.y;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size >= 2) {
    // Il contenuto segue le dita (dita in su = pagina in giù), come sul telefono e sui touchpad.
    scrollAcc += (centerY() - before) * SCROLL_SPEED;
    const notches = Math.trunc(scrollAcc / 120);
    if (notches) {
      scrollAcc -= notches * 120;
      pendingScroll += notches * 120;
      flushMouse();
    }
  } else if (!twoFingers) {
    pendingX += dx * SPEED;
    pendingY += dy * SPEED;
    flushMouse();
  }
});
for (const type of ['pointerup', 'pointercancel']) {
  pad.addEventListener(type, (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) { twoFingers = false; scrollAcc = 0; }
  });
}
$('click-left').addEventListener('click', () => post('/api/mouse', { action: 'left' }));
$('click-right').addEventListener('click', () => post('/api/mouse', { action: 'right' }));

// Tastierino numerico: un tocco = un tasto sul PC, in ordine.
let numQueue = Promise.resolve();
$('num-view').addEventListener('click', (e) => {
  const key = e.target.closest('[data-num]')?.dataset.num;
  if (!key) return;
  let body;
  if (key === 'back') body = { text: '', backspaces: 1 };
  else if (key === 'enter') body = { text: '\n', backspaces: 0 };
  else body = { text: key, backspaces: 0 };
  numQueue = numQueue.then(() => post('/api/type', body));
});
