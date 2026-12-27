// Phone page shell: join with a team name, keep the token, stream state, hand off to the game view.

import { h, post, stream, store, applyTheme } from './lib.js';
import { aiSettingsPanel } from './hub-ui.js';

const TOKEN_KEY = 'bs-games-token';
const app = document.getElementById('app');
// Screens the hub owns (AI settings) sit over the game's view, which stays untouched underneath.
const overlay = h('div', { class: 'overlay', hidden: true });
app.after(overlay);
let panel = null;
// Every phone but the captain's can take over, in any game and at any point in it.
const takeOver = h('button', { type: 'button', class: 'btn ghost small', onclick: becomeCaptain }, 'Become Captain');
const takeOverBar = h('div', { class: 'take-over', hidden: true }, takeOver);
overlay.after(takeOverBar);
let takeCaptain = null;
const toastEl = document.getElementById('toast');
let conn = null;
let view = null;
let viewId = null;
let lastState = null;
let seenServerId = null;
const NOTICE_KEY = 'bs-games-notice';
let joinNotice = '';
try {
  joinNotice = sessionStorage.getItem(NOTICE_KEY) ?? '';
  sessionStorage.removeItem(NOTICE_KEY);
} catch { /* ignore */ }

let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3500);
}

const GONE_MESSAGES = {
  removed: 'The captain took your team off the table. You can join again.',
  replaced: 'Another phone took over your team.',
  unknown: '',
};

const captainName = (state) => state?.teams.find((t) => t.captain)?.name;

async function becomeCaptain() {
  const name = captainName(lastState);
  if (!takeCaptain || !confirm(name ? `${name} is the captain. Take over?` : 'Become the captain?')) return;
  takeOver.disabled = true;
  await takeCaptain();
  takeOver.disabled = false;
}

/** Show or hide the button, and tell both phones when the captain changes. */
function captainChanged(before, state) {
  takeOverBar.hidden = !state.you || state.you.captain;
  if (!before?.you || !state.you || before.you.captain === state.you.captain) return;
  const name = captainName(state);
  if (state.you.captain) toast("You're the captain now.");
  else if (name) toast(`${name} is the captain now.`);
}

function showJoin() {
  takeOverBar.hidden = true;
  conn?.stop();
  conn = null;
  lastState = null;
  view = null;
  viewId = null;
  const input = h('input', {
    id: 'team-name',
    type: 'text',
    autocomplete: 'off',
    autocapitalize: 'words',
    enterkeyhint: 'go',
    maxlength: 40,
    placeholder: 'e.g. The Tinsel Twins',
    'aria-describedby': 'join-error',
    required: true,
  });
  const err = h('p', { id: 'join-error', class: 'error', role: 'alert' }, joinNotice);
  const btn = h('button', { type: 'submit', class: 'btn big primary' }, 'Join');
  const form = h('form', {
    class: 'join-form',
    async onsubmit(e) {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      const r = await post('/api/join', { name: input.value });
      btn.disabled = false;
      if (!r.ok) { err.textContent = r.error; input.focus(); return; }
      store.set(TOKEN_KEY, r.token);
      joinNotice = '';
      connect(r.token);
    },
  },
  h('label', { for: 'team-name' }, 'Team name'),
  input, err, btn);
  app.replaceChildren(
    h('section', { class: 'join' },
      h('h1', { class: 'logo' }, 'Pull up a chair'),
      h('p', { class: 'lede' }, 'Party games on the big screen. Pick a team name to join.'),
      form),
  );
  setTimeout(() => input.focus(), 50);
}

async function loadView(gameId) {
  if (viewId === gameId) return;
  view = await import(`/games/${encodeURIComponent(gameId)}/phone.js`);
  viewId = gameId;
}

function connect(token) {
  conn?.stop();
  app.replaceChildren(h('p', { class: 'connecting' }, 'Finding the table…'));
  const api = {
    token,
    async action(type, data = {}) {
      const r = await post('/api/action', { token, type, ...data });
      if (r.gone) { store.remove(TOKEN_KEY); showJoin(); }
      else if (!r.ok && r.error && !data.quiet) toast(r.error);
      return r;
    },
    toast,
    openAiSettings() {
      panel = aiSettingsPanel(api, closeOverlay);
      overlay.replaceChildren(panel.el);
      overlay.hidden = false;
      app.hidden = true;
      if (lastState) panel.update(lastState);
      window.scrollTo(0, 0);
      // Refresh the model list each time the screen opens.
      api.action('aiRefresh', { quiet: true });
    },
  };
  takeCaptain = () => api.action('takeCaptain');
  function closeOverlay() {
    panel = null;
    overlay.hidden = true;
    overlay.replaceChildren();
    app.hidden = false;
  }
  let rendering = Promise.resolve();
  conn = stream(`/api/events?token=${encodeURIComponent(token)}`, {
    onState(state) {
      // A new server (restarted or updated) may have new page code: reload to pick it up.
      if (seenServerId && state.serverId && state.serverId !== seenServerId) { location.reload(); return; }
      seenServerId = state.serverId;
      captainChanged(lastState, state);
      lastState = state;
      applyTheme(state.theme);
      if (panel) {
        // Only the captain, and only in the lobby.
        if (!state.ai || state.game?.phase !== 'lobby') closeOverlay();
        else panel.update(state);
      }
      rendering = rendering.then(async () => {
        if (state !== lastState) return;
        await loadView(state.gameId);
        view.render(app, state, api);
      }).catch((e) => console.error(e));
    },
    onGone(reason) {
      // Back to the join screen. Reload so the page code matches the server we're on now;
      // the message survives the reload in sessionStorage.
      store.remove(TOKEN_KEY);
      try { sessionStorage.setItem(NOTICE_KEY, GONE_MESSAGES[reason] ?? ''); } catch { /* ignore */ }
      location.reload();
    },
    onStatus(up) {
      document.body.classList.toggle('offline', !up);
    },
  });
}

const offlineBar = h('div', { class: 'offline-bar', role: 'status' }, 'Reconnecting…');
document.body.append(offlineBar);

const saved = store.get(TOKEN_KEY);
if (saved) connect(saved);
else showJoin();
