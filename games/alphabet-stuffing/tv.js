// Alphabet Stuffing: TV view. render(root, state, api) is called with every full state.
// During answering the TV gets no answers at all, only who is done.

import { h, crown, aiTag, teamLabel, localDeadline, secondsLeft, ordinal, reducedMotion } from '/js/lib.js';
import { tvGamePicker } from '/js/hub-ui.js';

let prev = null;
let screenKey = '';
let deadline = null;
let lastTickSecond = null;
let clockTimer = null;
let stopArmedUntil = 0;
let lastArgs = null;

loadCss();

function loadCss() {
  if (document.getElementById('as-css')) return;
  document.head.append(h('link', { id: 'as-css', rel: 'stylesheet', href: '/games/alphabet-stuffing/client.css' }));
}

export function render(root, state, api) {
  lastArgs = [root, state, api];
  const g = state.game;
  const key = `${g.phase}:${g.round}:${g.review?.index ?? ''}`;
  const fresh = key !== screenKey;
  screenKey = key;
  playSounds(prev, state, api.sound);

  const teams = new Map(state.teams.map((t) => [t.id, t]));
  const body = {
    lobby: () => lobby(state, api),
    letter: () => letterView(state),
    answering: () => answering(state),
    review: () => review(state, teams),
    scores: () => scores(state, teams),
    winner: () => winner(state, teams),
  }[g.phase]?.() ?? h('p', null, 'Hmm.');

  const screen = h('div', { class: ['tv-screen', 'as', 'phase-' + g.phase, fresh && !reducedMotion() && 'enter'] },
    topBar(state, api),
    h('section', { class: 'tv-body' }, body),
    g.phase === 'lobby' ? null : teamStrip(state));
  root.replaceChildren(screen);
  if (g.phase === 'review') fitRows(screen);

  deadline = g.phase === 'answering' ? localDeadline(g.remainingMs) : null;
  if (fresh) lastTickSecond = null;
  startClock(api.sound);
  prev = state;
}

// ---- pieces ---------------------------------------------------------------------

function topBar(state, api) {
  const g = state.game;
  const right = [];
  if (['letter', 'answering', 'review', 'scores'].includes(g.phase)) {
    right.push(h('span', { class: 'round' }, `Letter ${g.round} Of ${g.rounds}`));
    right.push(stopButton(api));
  }
  return h('header', { class: 'tv-top' },
    h('h1', { class: 'logo' + (g.phase === 'lobby' ? ' big' : '') }, 'Alphabet Stuffing'),
    h('div', { class: 'tv-top-right' }, right));
}

function stopButton(api) {
  const armed = Date.now() < stopArmedUntil;
  return h('button', {
    type: 'button',
    class: ['btn', 'stop', armed && 'armed'],
    'aria-label': armed ? 'Tap Again To Stop The Game' : 'Stop The Game',
    onclick: async (e) => {
      e.currentTarget.blur();
      if (Date.now() < stopArmedUntil) {
        stopArmedUntil = 0;
        const r = await api.action('end');
        if (!r.ok) api.flash(r.error);
        return;
      }
      stopArmedUntil = Date.now() + 4000;
      if (lastArgs) render(...lastArgs);
      setTimeout(() => { if (lastArgs && Date.now() >= stopArmedUntil) render(...lastArgs); }, 4100);
    },
  }, armed ? '■ Tap Again To Stop' : '■ Stop Game');
}

function who(team) {
  if (!team) return h('span', { class: 'who gone' }, 'A team that left');
  return h('span', { class: ['who', !team.connected && 'Away'] }, crown(team.colour), h('span', { class: 'name' }, team.name), aiTag(team));
}

function letterTile(letter, cls = '') {
  return h('div', { class: 'letter-tile ' + cls, 'aria-label': `The letter ${letter}` }, letter);
}

function teamStrip(state) {
  const g = state.game;
  const done = new Set(g.done ?? []);
  const players = new Set(g.players ?? []);
  return h('footer', { class: ['team-strip', state.teams.length > 8 && 'compact'], 'aria-label': 'Teams' },
    state.teams.map((t) => {
      const status = [];
      if (g.phase === 'answering') {
        if (!players.has(t.id)) status.push(h('span', { class: 'tag' }, 'Next Letter'));
        else if (done.has(t.id)) status.push(h('span', { class: 'tag locked' }, '✓ Done'));
        else status.push(h('span', { class: 'tag thinking' }, '…'));
      }
      if (!t.connected) status.push(h('span', { class: 'tag away' }, 'Away'));
      return h('div', { class: ['chip', !t.connected && 'Away', done.has(t.id) && 'is-locked'] },
        crown(t.colour),
        h('span', { class: 'name' }, t.name),
        aiTag(t),
        h('span', { class: 'pts', 'aria-label': `${g.totals[t.id] ?? 0} points` }, String(g.totals[t.id] ?? 0)),
        status);
    }));
}

function categoryList(g, cls = '') {
  return h('ol', { class: 'cat-list ' + cls }, g.categories.map((c) => h('li', null, c.name)));
}

// ---- screens -------------------------------------------------------------------------

function lobby(state, api) {
  const g = state.game;
  const n = state.teams.length;
  const need = Math.max(0, state.minTeams - n);
  const captain = state.teams.find((t) => t.captain);
  const controls = [];
  if (!api.sound.enabled) {
    controls.push(h('button', { class: 'btn sound', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.enable(); api.sound.play('join'); } }, '🔊 Turn Sound On'));
  } else {
    controls.push(h('button', { class: 'btn sound on', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.disable(); } },
      api.sound.ready ? '🔊 Sound Is On' : '🔊 Sound On: Tap Anywhere To Start'));
  }
  if (state.resume) {
    controls.push(h('div', { class: 'resume' },
      h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
        e.currentTarget.blur();
        const r = await api.action('resume');
        if (!r.ok) api.flash(r.error);
      } }, '↺ Resume Last Game'),
      h('span', { class: 'small' }, [state.resume.gameName, state.resume.teams.join(', ')].filter(Boolean).join(': ')),
      h('button', { class: 'btn ghost', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.action('dismissResume'); } }, 'Start Fresh')));
  }
  return h('div', { class: 'lobby' },
    h('div', { class: 'join-card' },
      h('p', { class: 'step' }, 'Scan To Join'),
      h('img', { class: 'qr', src: `${api.qrUrl}?u=${encodeURIComponent(state.joinUrl)}`, alt: 'QR code to join the game' }),
      h('p', { class: 'url' }, state.joinUrl.replace(/^https?:\/\//, '')),
      h('p', { class: 'small' }, 'Same Wi-Fi, then pick a team name.')),
    h('div', { class: 'lobby-side' },
      tvGamePicker(state, api),
      h('h2', null, n ? `Round The Table (${n}/${state.maxTeams})` : 'No Teams Yet'),
      h('ul', { class: ['lobby-teams', n > 6 && 'many'] },
        state.teams.map((t) => h('li', { class: !t.connected && 'Away' },
          who(t),
          t.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
          !t.connected ? h('span', { class: 'tag away' }, 'Away') : null))),
      h('p', { class: 'status' }, need
        ? `Waiting for ${need} more team${need === 1 ? '' : 's'}`
        : captain ? `${captain.name} (captain) starts the game` : 'Ready when you are'),
      h('p', { class: 'settings' }, `${g.settings.rounds} letter${g.settings.rounds === 1 ? '' : 's'} · ${g.settings.minutes ? `${g.settings.minutes} minutes each` : 'no time limit'}`,
        state.games?.length > 1 ? ' · tap a game above, or the captain picks on their phone' : ''),
      h('div', { class: 'controls' }, controls)));
}

function letterView(state) {
  const g = state.game;
  return h('div', { class: 'letter-view' },
    h('div', { class: 'letter-side' },
      h('p', { class: 'kicker' }, 'Your Letter Is'),
      letterTile(g.letter, 'huge'),
      h('p', { class: 'hint' }, 'The captain can redraw it, then starts the round.')),
    h('div', { class: 'cats-side' }, h('p', { class: 'kicker' }, 'Categories'), categoryList(g)));
}

function answering(state) {
  const g = state.game;
  const done = (g.done ?? []).length;
  const total = (g.players ?? []).length;
  return h('div', { class: 'letter-view' },
    h('div', { class: 'letter-side' },
      letterTile(g.letter, 'huge'),
      g.remainingMs != null
        ? h('div', { class: 'countdown', role: 'timer' }, h('span', { class: 'secs' }, fmtClock(g.remainingMs)))
        : h('div', { class: 'countdown off' }, h('span', { class: 'unit' }, 'No Time Limit')),
      h('p', { class: 'answered' }, `${done} of ${total} done`)),
    h('div', { class: 'cats-side' }, h('p', { class: 'kicker' }, `Everything Starting With ${g.letter}`), categoryList(g)));
}

function fmtClock(ms) {
  const secs = Math.max(0, Math.ceil((ms ?? 0) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function review(state, teams) {
  const g = state.game;
  const rv = g.review;
  const sizes = new Map();
  for (const r of rv.rows) if (r.status === 'valid') sizes.set(r.group, (sizes.get(r.group) ?? 0) + 1);
  // Matched answers sit next to each other.
  const order = [...rv.rows].sort((a, b) => (a.group ?? '~').localeCompare(b.group ?? '~'));
  return h('div', { class: 'review' },
    h('div', { class: 'review-head' },
      letterTile(g.letter),
      h('div', null,
        h('p', { class: 'kicker' }, `Category ${rv.index + 1} Of ${rv.total}`),
        h('p', { class: 'cat-name' }, rv.category.name))),
    h('div', { class: 'answers' }, order.map((r) => {
      const matched = r.status === 'valid' && sizes.get(r.group) > 1;
      const tags = [];
      if (r.status === 'rejected') tags.push(h('span', { class: 'tag' }, r.reason === 'wrong-letter' ? `Not ${g.letter}` : 'Rejected'));
      if (r.status === 'blank') tags.push(h('span', { class: 'tag' }, 'No Answer'));
      if (matched) tags.push(h('span', { class: 'tag' }, 'Matched'));
      if (r.same.length) tags.push(h('span', { class: 'tag same' }, 'Same?'));
      return h('div', { class: ['slip', 'answer-slip', r.status !== 'valid' && 'out', matched && 'matched'] },
        h('div', { class: 'slip-top' }, who(teams.get(r.teamId)), h('span', { class: 'pts' }, r.points ? `+${r.points}` : '0')),
        h('p', { class: 'slip-label' }, r.text.trim() ? r.text : '—'),
        tags.length ? h('div', { class: 'tags' }, tags) : null);
    })),
    h('p', { class: 'hint' }, 'Unique answers score 2, shared answers 1. The captain settles disputes.'));
}

/** Shrink the answer slips a step at a time until they fit. Never below the minimum size. */
function fitRows(screen) {
  const box = screen.querySelector('.answers');
  if (!box) return;
  for (let level = 0; level <= 3; level++) {
    box.dataset.fit = String(level);
    screen.dataset.fit = String(level);
    if (box.scrollHeight <= box.clientHeight + 1) return;
  }
}
const refit = () => { const sc = document.querySelector('.tv-screen.as.phase-review'); if (sc) fitRows(sc); };
window.addEventListener('resize', refit);
document.fonts?.ready.then(refit);

function table(state, teams, { round = false } = {}) {
  const g = state.game;
  const rows = state.teams.map((t) => ({ t, p: g.totals[t.id] ?? 0, r: g.roundPoints?.[t.id] })).sort((a, b) => b.p - a.p);
  let place = 0;
  let last = null;
  return h('ol', { class: ['table', rows.length > 6 && 'compact'] }, rows.map(({ t, p, r }, i) => {
    if (p !== last) { place = i + 1; last = p; }
    return h('li', { class: g.winners?.includes(t.id) && 'champ' },
      h('span', { class: 'place' }, ordinal(place)),
      who(teams.get(t.id)),
      round && r != null ? h('span', { class: 'round-pts' }, `+${r}`) : null,
      h('span', { class: 'pts' }, String(p)));
  }));
}

function scores(state, teams) {
  const g = state.game;
  const lastRound = g.round >= g.rounds;
  return h('div', { class: 'as-scores' },
    h('div', { class: 'scores-side' },
      h('p', { class: 'kicker' }, `Letter ${g.letter} Scored`),
      letterTile(g.letter, 'huge'),
      h('p', { class: 'hint' }, lastRound ? 'That was the last letter.' : `Next: letter ${g.round + 1} of ${g.rounds}.`)),
    table(state, teams, { round: true }));
}

function winner(state, teams) {
  const g = state.game;
  const ws = g.winners.map((id) => teams.get(id)).filter(Boolean);
  return h('div', { class: 'winner' },
    h('div', { class: 'champion' },
      ws.length ? h('div', { class: 'crowns' }, ws.map((t) => crown(t.colour, 'crown huge'))) : null,
      h('p', { class: 'kicker' }, ws.length > 1 ? 'Joint Winners' : ws.length ? 'Winners' : 'Game Over'),
      h('p', { class: 'champ-name' }, ws.length ? ws.map(teamLabel).join(' & ') : 'No Points Scored'),
      ws.length ? h('p', { class: 'small' }, `${g.totals[ws[0].id] ?? 0} points`) : null),
    table(state, teams),
    h('p', { class: 'hint' }, 'The captain can play again, or pick another game.'));
}

// ---- clock and sound -------------------------------------------------------------------

function startClock(snd) {
  clearInterval(clockTimer);
  if (deadline == null) return;
  const tick = () => {
    const secs = secondsLeft(deadline);
    const el = document.querySelector('.as .countdown .secs');
    if (el) {
      el.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      el.parentElement.classList.toggle('urgent', secs <= 10);
    }
    if (secs <= 5 && secs > 0 && secs !== lastTickSecond) { lastTickSecond = secs; snd.play('tick'); }
    if (secs <= 0) clearInterval(clockTimer);
  };
  tick();
  clockTimer = setInterval(tick, 200);
}

function playSounds(before, after, snd) {
  if (!before || !snd.enabled) return;
  const a = before.game;
  const b = after.game;
  if (after.teams.length > before.teams.length) snd.play('join');
  if (a.phase === 'answering' && b.phase === 'answering' && (b.done?.length ?? 0) > (a.done?.length ?? 0)) snd.play('locked');
  if (a.phase !== 'letter' && b.phase === 'letter') snd.play('join');
  if (a.phase !== 'scores' && b.phase === 'scores') snd.play('pies');
  if (a.phase !== 'winner' && b.phase === 'winner' && b.winners?.length) snd.play('winner');
}
