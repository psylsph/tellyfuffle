// The Naughty List: phone view. render(root, state, api) is called with every full state.
// The phone never shows which button was tapped: after Yes, No or Pass alike it says "Answer In".
// Yes and No look the same, sound the same and animate the same.
// Anything for adults lives in client-adult.js, loaded only when the game has that version.

import { h, crown, localDeadline, secondsLeft } from '/js/lib.js';
import { gamePicker, themePicker, renameForm, removeTeams, aiLobbyButtons } from '/js/hub-ui.js';

let frame = null;
let screen = null;
let screenKey = '';
let clockTimer = null;
let adult = null; // client-adult.js, once loaded
let adultLoading = null;
let lastArgs = null;

loadCss();

function loadAdult() {
  adultLoading ??= import('/games/naughty-list/client-adult.js')
    .then((m) => { adult = m; screenKey = ''; if (lastArgs) render(...lastArgs); })
    .catch(() => { adultLoading = null; });
}

export function render(root, state, api) {
  lastArgs = [root, state, api];
  if (state.game.adult && !adult) loadAdult();
  if (!frame || !root.contains(frame.el)) {
    frame = buildFrame();
    root.replaceChildren(frame.el);
    screenKey = '';
  }
  const g = state.game;
  const kind = screenFor(g);
  const key = `${kind}:${g.number ?? ''}`;
  if (key !== screenKey) {
    screen?.destroy?.();
    screenKey = key;
    screen = SCREENS[kind](state, api);
    set(frame.main, screen.el);
    window.scrollTo(0, 0);
  }
  updateHeader(state);
  screen.update(state);
  set(frame.captain, captainMenu(state, api));
}

/** Which screen this phone shows. Phones not playing never get a statement screen. */
function screenFor(g) {
  if (g.phase === 'lobby') return 'lobby';
  if (g.adult && g.phase !== 'end' && !adult) return 'loading';
  if (g.adultsOnly && g.consent == null) return 'consent';
  if (!g.eligible) return 'sittingOut';
  if (g.phase === 'consent') return 'waitingToBegin';
  return g.phase;
}

/** Helpers handed to client-adult.js. */
const ui = {
  button: (...a) => button(...a),
  busy: (fn) => busy(fn),
  set: (...a) => set(...a),
  rerender: () => { if (lastArgs) render(...lastArgs); },
  seg: null, // set by the lobby, which knows the settings
};

function loadCss() {
  if (document.getElementById('nl-css')) return;
  document.head.append(h('link', { id: 'nl-css', rel: 'stylesheet', href: '/games/naughty-list/client.css' }));
}

function set(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

function buildFrame() {
  const header = h('header', { class: 'me' });
  const warn = h('p', { class: 'warn', role: 'alert', hidden: true });
  const main = h('section', { class: 'screen nl' });
  const captain = h('div', { class: 'captain-menu' });
  return { el: h('div', { class: 'frame' }, header, warn, main, captain), header, main, captain, warn };
}

function updateHeader(state) {
  const me = state.you;
  const g = state.game;
  if (!me) return;
  set(frame.header,
    crown(me.colour),
    h('span', { class: 'my-name' }, me.name),
    me.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
    adult && g.adult ? adult.phone.badge(g) : null);
  frame.warn.hidden = !(me.captain && state.fewTeams);
  frame.warn.textContent = state.fewTeams
    ? `Fewer than ${state.minTeams} players are connected. You can carry on, but answers are less secret.`
    : '';
}

function button(label, onclick, cls = '', attrs = {}) {
  return h('button', { type: 'button', class: 'btn ' + cls, onclick, ...attrs }, label);
}

function busy(fn) {
  return async (e) => {
    const b = e.currentTarget;
    if (b.disabled) return;
    b.disabled = true;
    try { await fn(e); } finally { b.disabled = false; }
  };
}

function card(text, cls = '') {
  return h('blockquote', { class: 'statement-card ' + cls }, text);
}

// ---- lobby ---------------------------------------------------------------------

function lobbyScreen(state, api) {
  const rename = renameForm(api);
  const status = h('p', { class: 'status' });
  const captainBox = h('div', { class: 'captain-box' });
  const el = h('div', { class: 'lobby' },
    h('h1', { class: 'big-msg' }, "You're In!"),
    h('p', { class: 'small' }, 'One person per phone, please: your answers are yours alone.'),
    status,
    rename.el,
    captainBox,
    h('details', { class: 'how', open: true },
      h('summary', null, 'How To Play'),
      h('ol', null,
        h('li', null, 'The TV shows a statement: "I have never…"'),
        h('li', null, 'Answer in secret on your phone: Yes, I Have or No, Never. Or Pass.'),
        h('li', null, 'The TV shows only how many said yes and no. Never who.'),
        h('li', null, 'If fewer than 4 people answer, the totals stay secret too.')),
      h('p', { class: 'small' }, "We only show totals. If everyone says yes, though, the secret's out!")));

  function update(s) {
    const g = s.game;
    rename.update(s);
    const people = s.teams.filter((t) => !t.bot && t.connected).length;
    const need = Math.max(0, s.minTeams - people);
    status.textContent = need
      ? `Waiting for ${need} more ${need === 1 ? 'person' : 'people'} to join.`
      : s.you?.captain ? 'Everyone here? Start when ready.' : 'Waiting for the captain to start.';
    if (!s.you?.captain) { set(captainBox); return; }
    const seg = (label, field, values, fmt) => h('fieldset', { class: 'seg' },
      h('legend', null, label),
      values.map((v) => h('button', {
        type: 'button',
        class: ['btn', 'seg-btn', g.settings[field] === v && 'on'],
        'aria-pressed': String(g.settings[field] === v),
        onclick: busy(() => api.action('settings', { [field]: v })),
      }, g.settings[field] === v ? '✓ ' + fmt(v) : fmt(v))));
    ui.seg = seg;
    const extra = adult && g.adult;
    const start = (extra ? adult.phone.start(s, api, ui, need) : null)
      ?? [
        button(need ? `Need ${need} More ${need === 1 ? 'Person' : 'People'}` : 'Start The Game',
          busy(() => api.action('start')), 'big primary', { disabled: need > 0 }),
        // Force play: start anyway, e.g. alone to read through the statements.
        need ? button('Force Play Anyway', busy(() => api.action('start', { force: true })), 'ghost force') : null,
      ];
    set(captainBox,
      h('h2', null, 'Captain Controls'),
      gamePicker(s, api),
      themePicker(s, api),
      aiLobbyButtons(s, api),
      s.teams.some((t) => t.bot) ? h('p', { class: 'small' }, "AI teams don't play this one: made-up answers would spoil the totals.") : null,
      extra ? adult.phone.version(s, api, ui) : null,
      seg('Length', 'length', [10, 20, 0], (v) => (v ? String(v) : 'Unlimited')),
      seg('Time Per Statement', 'seconds', [20, 40, 0], (v) => (v ? `${v}s` : 'Off')),
      start,
      removeTeams(s, api));
  }
  return { el, update };
}

// ---- extra screens: these live in client-adult.js -----------------------------------------

const adultScreen = (name) => (state, api) => adult.phone[name](state, api, ui);

function loadingScreen() {
  return { el: h('p', { class: 'big-msg wait' }, 'One moment…'), update() {} };
}

// ---- statement ---------------------------------------------------------------------

function statementScreen(state, api) {
  let changing = false; // "Change Answer" tapped: show the buttons again (never the old choice)
  let deadline = null;
  const head = h('div', { class: 'statement-head' });
  const body = h('div', { class: 'answer-area' });
  const el = h('div', { class: 'statement' }, head, body);

  const send = (choice) => busy(async () => {
    const r = await api.action('answer', { choice });
    if (r.ok) { changing = false; draw(lastState); }
  });
  let lastState = state;

  function draw(s) {
    lastState = s;
    const g = s.game;
    if (g.responded && !changing) {
      set(body,
        h('p', { class: 'answer-in', role: 'status' }, 'Answer In'),
        h('p', { class: 'small' }, `${g.answered} of ${g.of} answered`),
        button('Change Answer', () => { changing = true; draw(lastState); }, 'ghost'));
      return;
    }
    set(body,
      h('div', { class: 'answer-buttons' },
        button('Yes, I Have', send('yes'), 'answer'),
        button('No, Never', send('no'), 'answer')),
      button('Pass', send('pass'), 'ghost pass'),
      h('p', { class: 'small' }, `${g.answered} of ${g.of} answered`));
  }

  return {
    el,
    update(s) {
      const g = s.game;
      set(head,
        h('p', { class: 'kicker' }, g.length ? `${g.number} Of ${g.length}` : `Statement ${g.number}`),
        card(g.statement ?? ''),
        g.remainingMs != null ? h('p', { class: 'countdown' }, h('span', { class: 'secs' }, String(Math.ceil(g.remainingMs / 1000))), 's') : null);
      deadline = g.remainingMs != null ? localDeadline(g.remainingMs) : null;
      clearInterval(clockTimer);
      if (deadline != null) {
        clockTimer = setInterval(() => {
          const el2 = head.querySelector('.secs');
          if (el2) el2.textContent = String(secondsLeft(deadline));
        }, 250);
      }
      draw(s);
    },
    destroy() { clearInterval(clockTimer); },
  };
}

// ---- result and end ---------------------------------------------------------------------

function resultScreen(state, api) {
  const body = h('div', { class: 'result' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      set(body,
        h('p', { class: 'kicker' }, g.length ? `${g.number} Of ${g.length}` : `Statement ${g.number}`),
        card(g.statement ?? '', 'small'),
        g.tooFew || !g.totals
          ? h('p', { class: 'too-few' }, 'Too few answers to keep it secret')
          : h('div', { class: 'phone-totals' },
            h('p', null, h('span', { class: 'n' }, String(g.totals.yes)), ' said Yes, I Have'),
            h('p', null, h('span', { class: 'n' }, String(g.totals.no)), ' said No, Never')),
        s.you?.captain
          ? button('Next Statement', busy(() => api.action('next')), 'big primary')
          : h('p', { class: 'small wait' }, 'Watch the TV: the captain moves on.'));
    },
  };
}

function endScreen(state, api) {
  const body = h('div', { class: 'end' });
  return {
    el: body,
    update(s) {
      const sm = s.game.summary;
      set(body,
        h('p', { class: 'big-msg' }, "That's the list!"),
        sm?.counted
          ? [
            h('p', null, h('strong', null, 'Verdict: '), sm.verdict.label, ` (${Math.round(sm.verdict.share * 100)}% yes)`),
            h('p', { class: 'small' }, 'The rest of the verdict is on the TV.'),
          ]
          : h('p', { class: 'small' }, 'Not enough answers to judge anyone this time.'),
        s.you?.captain
          ? [
            button('Play Again', busy(() => api.action('playAgain')), 'big primary'),
            button('Back To Lobby', busy(() => api.action('backToLobby')), 'ghost'),
          ]
          : h('p', { class: 'small wait' }, 'The captain can play again or go back to the lobby.'));
    },
  };
}

// ---- captain menu ----------------------------------------------------------------------

const tools = h('details', { class: 'captain-tools' }, h('summary', null, 'Captain Tools'));

function captainMenu(state, api) {
  const g = state.game;
  if (!state.you?.captain || g.phase === 'lobby') return null;
  const items = [];
  const hide = adult && g.adult ? adult.phone.hide(g, api, ui) : null;
  if (g.phase === 'statement') {
    items.push(button('Close It Now', busy(() => api.action('close')), 'ghost'));
    items.push(button('Skip This One', busy(() => api.action('skip')), 'ghost'));
  }
  if (g.phase === 'result') items.push(button('Next Statement', busy(() => api.action('next')), 'ghost'));
  if (g.phase !== 'end') {
    items.push(button('End The Game', busy(async () => {
      if (confirm('End the game now and see the verdict?')) await api.action('end');
    }), 'danger'));
  }
  items.push(removeTeams(state, api));
  tools.replaceChildren(tools.firstChild, ...items.filter(Boolean));
  return h('div', null, hide, tools);
}

const SCREENS = {
  lobby: lobbyScreen,
  loading: loadingScreen,
  consent: adultScreen('consentScreen'),
  sittingOut: adultScreen('sittingOutScreen'),
  waitingToBegin: adultScreen('waitingToBeginScreen'),
  statement: statementScreen,
  result: resultScreen,
  end: endScreen,
};
