// The Naughty List: TV view. render(root, state, api) is called with every full state.
// The TV only ever gets counts and final totals: no names next to answers, no locked-in markers,
// and no team strip during play. While hidden it gets no statement at all.
// Anything for adults lives in client-adult.js, loaded only when the game has that version.

import { h, crown, aiTag, localDeadline, secondsLeft, reducedMotion } from '/js/lib.js';
import { tvGamePicker } from '/js/hub-ui.js';

let prev = null;
let screenKey = '';
let deadline = null;
let lastTickSecond = null;
let clockTimer = null;
let stopArmedUntil = 0;
let lastArgs = null;
let adult = null; // client-adult.js, once loaded
let adultLoading = null;

const NOISY_NOTICE = 'Noisy Yes is on. If you answer yes, the captain can make your phone give you away.';

loadCss();

function loadAdult() {
  adultLoading ??= import('/games/naughty-list/client-adult.js')
    .then((m) => { adult = m; if (lastArgs) render(...lastArgs); })
    .catch(() => { adultLoading = null; });
}

function loadCss() {
  if (document.getElementById('nl-css')) return;
  document.head.append(h('link', { id: 'nl-css', rel: 'stylesheet', href: '/games/naughty-list/client.css' }));
}

export function render(root, state, api) {
  lastArgs = [root, state, api];
  const g = state.game;
  if (g.adult && !adult) loadAdult();
  const key = `${g.phase}:${g.number ?? ''}:${g.hidden ? 'h' : ''}`;
  const fresh = key !== screenKey;
  screenKey = key;
  playSounds(prev, state, api.sound);

  let body;
  if (g.hidden && g.phase !== 'lobby') body = hiddenCover();
  else {
    body = {
      lobby: () => lobby(state, api),
      consent: () => adult?.tv.consent(g) ?? h('p', { class: 'cover-msg' }, 'One moment…'),
      notice: () => notice(),
      statement: () => statement(state),
      result: () => result(state),
      end: () => end(state),
    }[g.phase]?.() ?? h('p', null, 'Hmm.');
  }

  const screen = h('div', { class: ['tv-screen', 'nl', 'phase-' + g.phase, fresh && !reducedMotion() && 'enter'] },
    topBar(state, api),
    h('section', { class: 'tv-body' }, body));
  root.replaceChildren(screen);

  deadline = g.phase === 'statement' && !g.hidden && g.remainingMs != null ? localDeadline(g.remainingMs) : null;
  if (fresh) lastTickSecond = null;
  startClock(api.sound);
  prev = state;
}

// ---- pieces ---------------------------------------------------------------------

function topBar(state, api) {
  const g = state.game;
  const right = [];
  if (adult && g.adult) right.push(adult.tv.badge(g));
  if (g.noisy && g.phase !== 'lobby' && g.phase !== 'end') right.push(h('span', { class: 'badge noisy' }, '📣 Noisy Yes'));
  if (g.phase === 'statement' || g.phase === 'result') {
    right.push(h('span', { class: 'round' }, g.length ? `${g.number} Of ${g.length}` : `Statement ${g.number}`));
  }
  if (g.phase !== 'lobby' && g.phase !== 'end') right.push(stopButton(api));
  return h('header', { class: 'tv-top' },
    h('h1', { class: 'logo' + (g.phase === 'lobby' ? ' big' : '') }, 'The Naughty List'),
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
  return h('span', { class: ['who', !team.connected && 'Away'] }, crown(team.colour), h('span', { class: 'name' }, team.name), aiTag(team));
}

function card(text, cls = '') {
  return h('blockquote', { class: 'statement-card ' + cls }, text);
}

function pct(share) {
  return `${Math.round(share * 100)}%`;
}

// ---- screens -------------------------------------------------------------------------

function lobby(state, api) {
  const g = state.game;
  const people = state.teams.filter((t) => !t.bot);
  const bots = state.teams.filter((t) => t.bot);
  const n = people.length;
  const need = Math.max(0, state.minTeams - people.filter((t) => t.connected).length);
  const captain = state.teams.find((t) => t.captain);
  const controls = [];
  if (!api.sound.enabled) {
    controls.push(h('button', { class: 'btn sound', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.enable(); api.sound.play('join'); } }, '🔊 Turn Sound On'));
  } else {
    controls.push(h('button', { class: 'btn sound on', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.disable(); } },
      api.sound.ready ? '🔊 Sound Is On' : '🔊 Sound On: Tap Anywhere To Start'));
  }
  const len = g.settings.length ? `${g.settings.length} statements` : 'Unlimited statements';
  const secs = g.settings.seconds ? `${g.settings.seconds} seconds each` : 'no time limit';
  return h('div', { class: 'lobby' },
    h('div', { class: 'join-card' },
      h('p', { class: 'step' }, 'Scan To Join'),
      h('img', { class: 'qr', src: `${api.qrUrl}?u=${encodeURIComponent(state.joinUrl)}`, alt: 'QR code to join the game' }),
      h('p', { class: 'url' }, state.joinUrl.replace(/^https?:\/\//, '')),
      h('p', { class: 'small' }, 'One person per phone, then type your name.')),
    h('div', { class: 'lobby-side' },
      tvGamePicker(state, api),
      h('p', { class: 'secret-note' }, g.noisy ? `📣 ${NOISY_NOTICE}` : 'We only show totals. If everyone says yes, though, the secret\'s out!'),
      h('h2', null, n ? `Playing (${n})` : 'Nobody Yet'),
      h('ul', { class: ['lobby-teams', state.teams.length > 6 && 'many'] },
        state.teams.map((t) => h('li', { class: [!t.connected && 'Away', t.bot && 'benched'] },
          who(t),
          t.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
          t.bot ? h('span', { class: 'tag' }, 'Sits Out') : null,
          !t.connected ? h('span', { class: 'tag away' }, 'Away') : null))),
      bots.length ? h('p', { class: 'hint' }, "AI teams don't play this one: made-up answers would spoil the totals.") : null,
      h('p', { class: 'status' }, need
        ? `Waiting for ${need} more ${need === 1 ? 'person' : 'people'} (or the captain can force play)`
        : captain ? `${captain.name} (captain) starts the game` : 'Ready when you are'),
      h('p', { class: 'settings' }, adult && g.adult ? [adult.tv.version(g), ' '] : null, `${len} · ${secs}`),
      h('div', { class: 'controls' }, controls)));
}

function hiddenCover() {
  return h('div', { class: 'cover hidden-cover' },
    h('p', { class: 'cover-msg big' }, 'Back in a moment…'),
    h('p', { class: 'hint' }, 'The captain can bring the game back from their phone.'));
}

function notice() {
  return h('div', { class: 'cover' },
    h('p', { class: 'cover-msg big' }, '📣 Noisy Yes Is On'),
    h('p', { class: 'cover-msg' }, 'If you answer yes, the captain can make your phone give you away.'),
    h('p', { class: 'hint' }, 'You can always Pass. The captain starts once everyone has read this.'));
}

function statement(state) {
  const g = state.game;
  return h('div', { class: 'statement-view' },
    card(g.statement ?? ''),
    h('div', { class: 'statement-foot' },
      g.remainingMs != null
        ? h('div', { class: 'countdown', role: 'timer' }, h('span', { class: 'secs' }, String(Math.ceil(g.remainingMs / 1000))), h('span', { class: 'unit' }, 's'))
        : null,
      h('p', { class: 'answered', 'aria-live': 'polite' }, `${g.answered} of ${g.of} answered`)));
}

function bars(totals) {
  const total = totals.yes + totals.no;
  const bar = (label, n, cls) => h('div', { class: 'bar-row ' + cls },
    h('span', { class: 'bar-label' }, label),
    h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: `--w:${total ? (n / total) * 100 : 0}%` })),
    h('span', { class: 'bar-n' }, String(n)));
  return h('div', { class: 'bars' }, bar('Yes, I Have', totals.yes, 'yes'), bar('No, Never', totals.no, 'no'));
}

function result(state) {
  const g = state.game;
  return h('div', { class: 'result-view' },
    card(g.statement ?? '', 'small'),
    g.tooFew || !g.totals
      ? h('p', { class: 'too-few' }, 'Too few answers to keep it secret')
      : bars(g.totals),
    h('p', { class: 'hint' }, g.noisy && g.totals?.yes
      ? 'The captain can make the phones that said yes squeal, or move on to the next one.'
      : 'The captain moves on to the next one.'));
}

function end(state) {
  const sm = state.game.summary;
  if (!sm || !sm.counted) {
    return h('div', { class: 'end-view empty' },
      h('p', { class: 'cover-msg' }, 'That\'s the lot!'),
      h('p', { class: 'hint' }, 'Not enough answers to judge anyone this time. The captain can play again.'));
  }
  const award = (title, a) => h('div', { class: 'award' },
    h('p', { class: 'kicker' }, title),
    h('p', { class: 'award-text' }, a.statement),
    h('p', { class: 'award-n' }, `${a.yes} yes · ${a.no} no`));
  return h('div', { class: 'end-view' },
    h('div', { class: 'awards' },
      award('Guiltiest Secret', sm.guiltiest),
      award('Purest Hearts', sm.purest),
      award('Room Divider', sm.divider)),
    meter(sm.verdict),
    h('p', { class: 'hint' }, 'The captain can play again, or go back to the lobby.'));
}

function meter(verdict) {
  return h('div', { class: 'meter' },
    h('p', { class: 'kicker' }, 'The Naughty List Meter'),
    h('div', { class: 'meter-track' },
      h('span', { class: 'meter-end nice' }, 'Nice List'),
      h('div', { class: 'meter-bar' }, h('div', { class: 'meter-pin', style: `--at:${verdict.share * 100}%` })),
      h('span', { class: 'meter-end bad' }, 'Naughty List')),
    h('p', { class: 'verdict' }, verdict.label, h('span', { class: 'small' }, ` · ${pct(verdict.share)} yes`)));
}

// ---- clock and sound -------------------------------------------------------------------
// Sounds depend only on phases, never on answers.

function startClock(snd) {
  clearInterval(clockTimer);
  if (deadline == null) return;
  const tick = () => {
    const secs = secondsLeft(deadline);
    const el = document.querySelector('.nl .countdown .secs');
    if (el) {
      el.textContent = String(secs);
      el.parentElement.classList.toggle('urgent', secs <= 5);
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
  if (b.phase === 'statement' && (a.phase !== 'statement' || a.number !== b.number)) snd.play('join');
  if (a.phase !== 'end' && b.phase === 'end' && b.summary?.counted) snd.play('winner');
}
