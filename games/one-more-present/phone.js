// One More Present: phone view. render(root, state, api) is called with every full state.
// The lobby has text boxes, so it's built once and only its live parts are updated. The other
// screens have none: they're redrawn, but only when something they show has changed.

import { h, crown, localDeadline, secondsLeft } from '/js/lib.js';
import { gamePicker, themePicker, renameForm, removeTeams } from '/js/hub-ui.js';
import { loadCss, hat, parcel, player, nameOf, heldBy, settled, plural, who, chip, resultLine } from '/games/one-more-present/client-shared.js';

let frame = null;
let screen = null;
let screenKey = '';
let mode = 'take'; // the turn's tab
let picked = null; // the present picked, not yet confirmed
let buzzedFor = null;

loadCss();

export function render(root, state, api) {
  const first = !frame || !root.contains(frame.el);
  if (first) {
    frame = buildFrame();
    root.replaceChildren(frame.el);
    screenKey = '';
  }
  const g = state.game;
  const key = `${g.phase}:${g.drawn ?? ''}`;
  if (key !== screenKey) {
    screen?.destroy?.();
    screenKey = key;
    mode = 'take';
    picked = null;
    screen = g.phase === 'lobby' ? lobbyScreen(api) : liveScreen(SCREENS[g.phase], api);
    set(frame.main, screen.el);
    window.scrollTo(0, 0);
  }
  buzz(state, first);
  updateHeader(state);
  screen.update(state);
  set(frame.captain, captainMenu(state, api));
}

function set(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

function buildFrame() {
  const header = h('header', { class: 'me' });
  const main = h('section', { class: 'screen omp' });
  const captain = h('div', { class: 'captain-menu' });
  return { el: h('div', { class: 'frame' }, header, main, captain), header, main, captain };
}

function updateHeader(state) {
  const me = state.you;
  if (!me) return;
  const g = state.game;
  const slips = player(g, me.id)?.slips;
  set(frame.header,
    crown(me.colour),
    h('span', { class: 'my-name' }, me.name),
    me.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
    slips != null && ['draw', 'turn', 'result'].includes(g.phase) ? h('span', { class: 'slips-left' }, `${plural(slips, 'slip')} left`) : null);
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

/** Vibrate once when it's your turn, or you've been robbed. Never on a refresh. */
function buzz(state, first) {
  const g = state.game;
  const me = state.you?.id;
  const mine = (g.phase === 'draw' || g.phase === 'turn') && g.current === me ? `turn:${g.drawn}`
    : g.phase === 'result' && g.last?.from === me ? `robbed:${g.drawn}` : null;
  if (!me || !mine || mine === buzzedFor) return;
  buzzedFor = mine;
  if (!first) navigator.vibrate?.(mine.startsWith('turn') ? [200, 100, 200] : [80, 60, 80, 60, 400]);
}

// ---- lobby ------------------------------------------------------------------------------------

function lobbyScreen(api) {
  const rename = renameForm(api);
  const status = h('p', { class: 'status' });
  // Two boxes that must never be rebuilt while someone is typing.
  const nameInput = h('input', { id: 'add-player', type: 'text', maxlength: 40, autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: 'e.g. Grandma' });
  const addForm = h('form', {
    class: 'rename',
    async onsubmit(e) {
      e.preventDefault();
      const r = await api.action('addPlayer', { name: nameInput.value });
      if (r.ok) nameInput.value = '';
      nameInput.focus();
    },
  }, h('label', { for: 'add-player' }, 'Add Someone Without A Phone'),
  h('div', { class: 'row' }, nameInput, h('button', { type: 'submit', class: 'btn' }, 'Add')));
  const extras = h('ul', { class: 'extras' });

  const countInput = h('input', { id: 'present-count', type: 'text', inputmode: 'numeric', maxlength: 3, autocomplete: 'off', enterkeyhint: 'done' });
  let count = 0;
  let editing = false;
  const sendCount = async (n) => {
    const r = await api.action('settings', { presents: n });
    if (!r.ok && !editing) countInput.value = String(count);
  };
  countInput.addEventListener('focus', () => { editing = true; countInput.select(); });
  countInput.addEventListener('blur', () => {
    editing = false;
    const n = Number(countInput.value.trim());
    if (countInput.value.trim() && n !== count) sendCount(n);
    else countInput.value = String(count);
  });
  countInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); countInput.blur(); } });
  const countNote = h('p', { class: 'small' });
  const countBox = h('div', { class: 'count-box' },
    h('label', { for: 'present-count' }, 'How Many Presents?'),
    h('div', { class: 'row' },
      button('−', busy(() => sendCount(count - 1)), 'step', { 'aria-label': 'One Fewer' }),
      countInput,
      button('+', busy(() => sendCount(count + 1)), 'step', { 'aria-label': 'One More' })),
    countNote);

  const top = h('div');
  const segs = h('div');
  const bottom = h('div');
  const captainBox = h('div', { class: 'captain-box' }, h('h2', null, 'Captain Controls'), top, addForm, extras, countBox, segs, bottom);
  const el = h('div', { class: 'lobby' },
    h('h1', { class: 'big-msg' }, "You're In!"),
    status, rename.el, captainBox,
    h('details', { class: 'how', open: true },
      h('summary', null, 'How To Play'),
      h('ol', null,
        h('li', null, 'Everyone brings wrapped presents. Put a numbered sticker on each and pile them up.'),
        h('li', null, "Everybody's name goes in the hat several times. The TV draws one at a time."),
        h('li', null, 'When your name comes out, pick up, shake and squeeze. Then take a present from the pile, or steal one from somebody.'),
        h('li', null, "Been robbed? You get nothing back until your name comes out again."),
        h('li', null, 'A present that has been stolen enough times is taped up, and safe.'),
        h('li', null, 'When the hat is empty, open everything.'))));

  return {
    el,
    update(s) {
      const g = s.game;
      rename.update(s);
      const need = Math.max(0, g.minPlayers - g.players.length);
      status.textContent = need
        ? `Waiting for ${need} more ${need === 1 ? 'player' : 'players'}.`
        : s.you?.captain ? 'Everyone here? Start when the presents are numbered.' : 'Waiting for the captain to start.';
      captainBox.hidden = !s.you?.captain;
      if (!s.you?.captain) return;
      const seg = (label, field, values, fmt) => h('fieldset', { class: 'seg' },
        h('legend', null, label),
        values.map((v) => {
          const on = g.settings[field] === v;
          return button((on ? '✓ ' : '') + fmt(v), busy(() => api.action('settings', { [field]: v })), 'seg-btn' + (on ? ' on' : ''), { 'aria-pressed': String(on) });
        }));
      set(top, gamePicker(s, api), themePicker(s, api));
      set(extras, g.players.filter((p) => !p.phone).map((p) => h('li', null, who(p),
        button('Remove', busy(() => api.action('removePlayer', { playerId: p.id })), 'small', { 'aria-label': `Remove ${p.name}` }))));
      count = g.presentCount;
      if (!editing) countInput.value = String(count);
      const slips = g.settings.slips * g.players.length;
      set(countNote, count < slips
        ? h('span', { class: 'few' }, `⚠ That's fewer than the ${slips} slips in the hat, so some people may have to steal or miss out. `)
        : count > slips ? `${plural(count - slips, 'present')} at least will be left over. ` : 'One for every slip in the hat. ',
      g.settings.presents != null && count !== g.suggested
        ? button(`Use ${g.suggested}`, busy(() => api.action('settings', { presents: null })), 'small') : null);
      set(segs,
        seg('Slips Each', 'slips', [3, 4, 5], String),
        seg('Steals Before A Present Is Taped Up', 'stealLimit', [1, 2, 3, 0], (v) => (v ? String(v) : 'Unlimited')),
        seg('Open Presents', 'opening', ['end', 'taken'], (v) => (v === 'end' ? 'All At The End' : 'As Soon As Taken')),
        seg('Time Per Turn', 'seconds', [0, 20, 30, 60], (v) => (v ? `${v}s` : 'Unlimited')),
        seg('Show Slips Left', 'showSlips', [true, false], (v) => (v ? 'On' : 'Off')));
      set(bottom,
        s.resume ? h('div', { class: 'resume' },
          h('p', null, `A game from earlier can be resumed${s.resume.gameName ? ` (${s.resume.gameName})` : ''}: ${s.resume.teams.join(', ')}.`),
          button('↺ Resume Last Game', busy(() => api.action('resume')), 'primary'),
          button('Start Fresh Instead', busy(() => api.action('dismissResume')), 'ghost')) : null,
        button(need ? `Need ${need} More Player${need === 1 ? '' : 's'}` : 'Start The Game', busy(() => api.action('start')), 'big primary', { disabled: need > 0 }),
        removeTeams(s, api));
    },
    destroy() { editing = false; },
  };
}

// ---- during the game ------------------------------------------------------------------------------

/** A screen drawn by build(state, api, redraw), again only when what it shows has changed. */
function liveScreen(build, api) {
  const el = h('div');
  let shown = '';
  let last = null;
  let deadline = null;
  const redraw = () => set(el, build(last, api, redraw));
  const timer = setInterval(() => {
    const c = el.querySelector('.clock');
    if (c && deadline != null) c.textContent = `${plural(secondsLeft(deadline), 'second')} left`;
  }, 250);
  return {
    el,
    update(s) {
      last = s;
      deadline = localDeadline(s.game.remainingMs);
      const now = JSON.stringify([{ ...s.game, remainingMs: s.game.remainingMs != null }, s.you, s.captainId]);
      if (now === shown) return;
      shown = now;
      redraw();
    },
    destroy() { clearInterval(timer); },
  };
}

function myPresents(s) {
  const g = s.game;
  if (!g.playing) return h('p', { class: 'small' }, "You're not in this game. You can join the next one.");
  const over = g.phase === 'opening' || g.phase === 'end';
  const mine = over ? heldBy(g, s.you.id).map(settled) : heldBy(g, s.you.id);
  return h('div', { class: 'mine' },
    h('h2', null, 'Your Presents'),
    mine.length ? h('div', { class: 'chips' }, mine.map((p) => chip(p))) : h('p', { class: 'small' }, 'Nothing yet.'));
}

function drawScreen(s) {
  const g = s.game;
  if (!g.revealed) return [h('div', { class: 'phone-hat' }, hat('hat shaking')), h('p', { class: 'big-msg centred' }, 'Who will it be?'), myPresents(s)];
  return g.current === s.you?.id
    ? h('p', { class: 'its-you' }, "It's You!")
    : [h('p', { class: 'big-msg' }, `It's ${nameOf(g, g.current)}!`), myPresents(s)];
}

function turnScreen(s, api, redraw) {
  const g = s.game;
  const me = s.you?.id;
  const clock = g.remainingMs != null ? h('p', { class: 'clock', role: 'timer' }) : null;
  if (g.current === me) {
    return [h('p', { class: 'its-you' }, "It's You!"), clock,
      h('p', null, 'Have a good feel of the presents, then choose.'), chooser(s, api, redraw)];
  }
  const p = player(g, g.current);
  const items = [h('p', { class: 'big-msg' }, `It's ${p?.name}!`), clock];
  if (s.you?.captain) {
    items.push(h('p', { class: 'small' }, p?.phone && p.connected ? 'They can choose on their phone, or you can do it for them.' : `Choose for ${p?.name}: they aren't on a phone.`));
    items.push(chooser(s, api, redraw));
  } else {
    items.push(h('p', { class: 'small wait' }, 'Will they take one, or steal one?'));
  }
  items.push(myPresents(s));
  return items;
}

/** Pick Take or Steal, tap a present, then confirm on a button that says exactly what happens. */
function chooser(s, api, redraw) {
  const g = s.game;
  const you = g.current === s.you?.id;
  const name = nameOf(g, g.current);
  const pile = heldBy(g, null);
  const loot = g.presents.filter((p) => p.holder != null && p.holder !== g.current && !p.taped);
  if (mode === 'take' && !pile.length) mode = 'steal';
  if (mode === 'steal' && !loot.length) mode = 'take';
  const options = mode === 'take' ? pile : loot;
  if (!options.some((p) => p.number === picked)) picked = null;
  const tab = (id, label, list) => button(`${mode === id ? '✓ ' : ''}${label} (${list.length})`, () => { mode = id; picked = null; redraw(); },
    'seg-btn' + (mode === id ? ' on' : ''), { 'aria-pressed': String(mode === id), disabled: !list.length });
  const pick = (p) => h('button', {
    type: 'button', class: ['pick', p.number === picked && 'on'], 'aria-pressed': String(p.number === picked),
    onclick: () => { picked = p.number; redraw(); },
  }, chip(p));
  const chosen = g.presents.find((p) => p.number === picked);
  const label = !chosen ? 'Tap A Present'
    : mode === 'take' ? `Take Number ${picked}${you ? '' : ` For ${name}`}`
      : `Steal Number ${picked} From ${chosen.holder === s.you?.id ? 'You' : nameOf(g, chosen.holder)}`;
  const turn = g.drawn;
  return h('div', { class: 'chooser' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Take Or Steal' }, tab('take', 'Take', pile), tab('steal', 'Steal', loot)),
    mode === 'take'
      ? h('div', { class: 'picks' }, pile.map(pick))
      : g.players.filter((p) => loot.some((x) => x.holder === p.id)).map((p) => h('div', { class: 'loot' },
        who(p), h('div', { class: 'picks' }, loot.filter((x) => x.holder === p.id).map(pick)))),
    h('div', { class: 'confirm-bar' },
      button(label, busy(() => api.action(mode, { present: picked, turn })), 'big primary', { disabled: !chosen })));
}

function resultScreen(s, api) {
  const g = s.game;
  const me = s.you?.id;
  const r = g.last;
  const items = [];
  if (r?.from === me && r.type === 'steal') {
    items.push(h('p', { class: 'robbed' }, "You've Been Robbed!"),
      h('p', null, `${nameOf(g, r.playerId)} took number ${r.present}. Wait for your name to come out again.`));
  } else if (r?.playerId === me && r?.present) {
    items.push(h('p', { class: 'big-msg good' }, r.type === 'steal' ? `You stole number ${r.present}!` : `Number ${r.present} is yours!`),
      h('p', null, g.settings.opening === 'taken' && r.type === 'take' ? 'Open it!' : r.type === 'steal' ? `Sorry, ${nameOf(g, r.from)}.` : 'For now…'));
  } else items.push(h('p', { class: 'big-msg' }, resultLine(g)));
  if (s.you?.captain) {
    items.push(button(g.hatCount ? 'Draw The Next Name' : 'Open The Presents', busy(() => api.action('next')), 'big primary'));
  } else items.push(h('p', { class: 'small wait' }, g.hatCount ? 'The captain draws the next name.' : 'The hat is empty!'));
  items.push(myPresents(s));
  return items;
}

function openingScreen(s, api) {
  const g = s.game;
  const o = g.opening;
  const items = [];
  if (o.leftovers) items.push(h('p', { class: 'big-msg' }, 'The Leftovers!'), h('p', null, `Nobody owns ${o.leftovers.length === 1 ? 'number' : 'numbers'} ${o.leftovers.join(', ')}. Open them for laughs.`));
  else if (o.playerId === s.you?.id) items.push(h('div', { class: 'phone-hat' }, parcel(o.present)), h('p', { class: 'big-msg centred' }, `Open number ${o.present}!`));
  else items.push(h('p', { class: 'big-msg' }, `${nameOf(g, o.playerId)} opens number ${o.present}.`));
  if (s.you?.captain) {
    items.push(button(g.step + 1 < g.stepCount ? 'Next Present' : 'All Done', busy(() => api.action('next')), 'big primary'));
    if (g.step > 0) items.push(button('Go Back One', busy(() => api.action('back')), 'ghost wide'));
    if (g.hatCount) items.push(button('Stopped By Mistake? Back To The Hat', busy(() => api.action('backToHat')), 'ghost wide'));
  }
  items.push(myPresents(s));
  return items;
}

function endScreen(s, api) {
  const g = s.game;
  return [
    h('p', { class: 'big-msg' }, "That's everything!"),
    myPresents(s),
    s.you?.captain
      ? button('Play Again', busy(() => api.action('playAgain')), 'big primary')
      : h('p', { class: 'small wait' }, 'The captain can start another game.'),
    g.playing ? h('p', { class: 'small' }, 'Now who wants to swap?') : null,
  ];
}

// ---- captain menu -------------------------------------------------------------------------------------

const tools = h('details', { class: 'captain-tools' }, h('summary', null, 'Captain Tools'));

function captainMenu(state, api) {
  const g = state.game;
  if (!state.you?.captain || g.phase === 'lobby') return null;
  const undo = g.canUndo && ['draw', 'turn', 'result', 'opening'].includes(g.phase)
    ? button('↶ Undo The Last Turn', busy(() => api.action('undo')), 'finish') : null;
  const items = [];
  if (g.phase !== 'end') {
    items.push(button(g.phase === 'opening' ? 'End The Game' : 'Stop And Open The Presents', busy(async () => {
      const ask = g.phase === 'opening' ? 'End the game now?' : 'Stop drawing names and go to the opening?';
      if (confirm(ask)) await api.action('end');
    }), 'danger'));
    const extras = g.players.filter((p) => !p.phone);
    if (extras.length) {
      items.push(h('ul', { class: 'extras' }, extras.map((p) => h('li', null, who(p), button('Remove', busy(async () => {
        if (confirm(`Remove ${p.name}? Their presents go back in the pile.`)) await api.action('removePlayer', { playerId: p.id });
      }), 'danger small')))));
    }
  }
  items.push(removeTeams(state, api));
  tools.replaceChildren(tools.firstChild, ...items.filter(Boolean));
  return [undo, tools];
}

const SCREENS = { draw: drawScreen, turn: turnScreen, result: resultScreen, opening: openingScreen, end: endScreen };
