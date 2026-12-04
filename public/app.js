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

function showMessage(text, kind) {
  clearTimeout(messageTimer);
  messageEl.textContent = text;
  messageEl.className = kind || '';
  messageEl.hidden = !text;
  if (text && kind === 'ok') {
    messageTimer = setTimeout(() => { messageEl.hidden = true; }, 5000);
  }
}

function showPairing() {
  mainView.hidden = true;
  $('kbd-view').hidden = true;
  $('logout').hidden = true;
  pairView.hidden = false;
  titleEl.textContent = 'PC Remote';
  $('pin').focus();
}

function showMain(name) {
  pairView.hidden = true;
  mainView.hidden = false;
  $('kbd-view').hidden = true;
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

const NO_REPLY = 'Il PC non risponde. Controlla che sia acceso e sulla stessa rete Wi-Fi.';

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
      showMessage('');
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
  if (!/^\d{4,8}$/.test(pin)) {
    showMessage('Il PIN ha da 4 a 8 cifre.', 'error');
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
      showMessage('Troppi tentativi sbagliati. Riprova tra 15 minuti.', 'error');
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
  copy: 'Ctrl+C inviato.',
  paste: 'Ctrl+V inviato.',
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
function lockApp() {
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
