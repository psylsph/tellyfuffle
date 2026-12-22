// TV page shell: one stream, keyboard and touch fallbacks, sound, and the active game's view.

import { h, post, stream, applyTheme } from './lib.js';
import { sound } from './sound.js';

const app = document.getElementById('app');
let view = null; // the game's TV module
let viewId = null;
let lastState = null;
let seenServerId = null;

const nextBtn = h('button', {
  class: 'tv-next',
  type: 'button',
  'aria-label': 'Next (same as Space or Enter)',
  onclick: (e) => { e.currentTarget.blur(); advance(); },
}, 'Next ▸');
const offline = h('div', { class: 'tv-offline', hidden: true }, 'Reconnecting to the game…');
document.body.append(nextBtn, offline);

async function advance() {
  const r = await post('/api/action', { tv: 1, type: 'advance' });
  if (!r.ok && r.error) flash(r.error);
}

let flashTimer = null;
const flashEl = h('div', { class: 'tv-flash', role: 'status', hidden: true });
document.body.append(flashEl);
function flash(msg) {
  flashEl.textContent = msg;
  flashEl.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { flashEl.hidden = true; }, 3000);
}

document.addEventListener('keydown', (e) => {
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    advance();
  }
});

const api = {
  sound,
  action: (type, data = {}) => post('/api/action', { tv: 1, type, ...data }),
  flash,
  qrUrl: '/api/qr.svg',
};

async function loadView(gameId) {
  if (viewId === gameId) return;
  view = await import(`/games/${encodeURIComponent(gameId)}/tv.js`);
  viewId = gameId;
}

let rendering = Promise.resolve();
stream('/api/events?tv=1', {
  onState(state) {
    // A new server (restarted or updated) may have new page code: reload to pick it up.
    if (seenServerId && state.serverId && state.serverId !== seenServerId) { location.reload(); return; }
    seenServerId = state.serverId;
    lastState = state;
    applyTheme(state.theme);
    rendering = rendering.then(async () => {
      if (state !== lastState) return; // a newer one is queued
      await loadView(state.gameId);
      view.render(app, state, api);
    }).catch((e) => console.error(e));
  },
  onStatus(up) {
    offline.hidden = up;
  },
});

sound.onChange(() => { if (lastState && view) view.render(app, lastState, api); });

// Keep the screen awake where supported (TV laptops, iPads mirrored by AirPlay).
async function wake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not allowed: fine */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
wake();
