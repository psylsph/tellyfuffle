// One More Present: TV view. render(root, state, api) is called with every full state.

import { h, crown, localDeadline, secondsLeft, reducedMotion } from '/js/lib.js';
import { tvGamePicker } from '/js/hub-ui.js';
import { loadCss, hat, parcel, player, nameOf, heldBy, settled, plural, who, chip, resultLine, stealRule } from '/games/one-more-present/client-shared.js';

let prev = null;
let screenKey = '';
let screen = null;
let deadline = null;
let clockTimer = null;
let lastTickSecond = null;
let stopArmedUntil = 0;
let lastArgs = null;

loadCss();

export function render(root, state, api) {
  lastArgs = [root, state, api];
  const g = state.game;
  const key = `${g.phase}:${g.drawn ?? ''}:${g.revealed ?? ''}:${g.step ?? ''}:${g.last?.type ?? ''}:${Date.now() < stopArmedUntil}`;
  const fresh = key !== screenKey;
  // Don't restart the hat's shake when some other update arrives halfway through.
  if (!fresh && g.phase === 'draw' && screen && root.contains(screen)) return;
  screenKey = key;
  playSounds(prev?.game, state, api.sound);
  if (fresh && g.phase === 'draw' && !g.revealed && reducedMotion()) {
    setTimeout(() => api.action('advance', { draw: g.drawn }), 1000);
  }

  const body = {
    lobby: () => lobby(state, api),
    draw: () => draw(g),
    turn: () => [turnBanner(g), board(g)],
    result: () => [resultBanner(g), board(g)],
    opening: () => opening(g),
    end: () => end(g),
  }[g.phase]?.() ?? h('p', null, 'Hmm.');

  screen = h('div', { class: ['tv-screen', 'omp', 'phase-' + g.phase, fresh && !reducedMotion() && 'enter'] },
    topBar(g, api),
    h('section', { class: 'tv-body' }, body),
    ['turn', 'result'].includes(g.phase) ? legend(g) : null);
  root.replaceChildren(screen);
  fit(screen);

  deadline = g.phase === 'turn' ? localDeadline(g.remainingMs) : null;
  if (fresh) lastTickSecond = null;
  startClock(api.sound);
  prev = state;
}

// ---- pieces ---------------------------------------------------------------------------

function topBar(g, api) {
  const right = [];
  if (['draw', 'turn', 'result'].includes(g.phase)) {
    right.push(h('span', { class: 'round' }, `${plural(g.hatCount, 'slip')} in the hat`));
  }
  if (g.phase === 'opening') right.push(h('span', { class: 'round' }, `${g.step + 1} Of ${g.stepCount}`));
  if (!['lobby', 'end'].includes(g.phase)) right.push(stopButton(api));
  return h('header', { class: 'tv-top' },
    h('h1', { class: 'logo' + (g.phase === 'lobby' ? ' big' : '') }, 'One More Present'),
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

function legend(g) {
  const shown = g.presents.filter((p) => p.holder != null);
  const items = [
    shown.some((p) => p.steals) ? '×1 Stolen Once' : null,
    shown.some((p) => p.lastSteal) ? '⚠ One Steal Left' : null,
    shown.some((p) => p.taped) ? '🔒 Taped Up: Safe' : null,
  ].filter(Boolean);
  return h('footer', { class: 'legend' }, items.map((x) => h('span', null, x)));
}

// ---- lobby ------------------------------------------------------------------------------

function lobby(state, api) {
  const g = state.game;
  const n = g.players.length;
  const need = Math.max(0, g.minPlayers - n);
  const captain = state.teams.find((t) => t.captain);
  const controls = [];
  const blurThen = (fn) => async (e) => { e.currentTarget.blur(); await fn(); };
  if (!api.sound.enabled) {
    controls.push(h('button', { class: 'btn sound', type: 'button', onclick: blurThen(() => { api.sound.enable(); api.sound.play('join'); }) }, '🔊 Turn Sound On'));
  } else {
    controls.push(h('button', { class: 'btn sound on', type: 'button', onclick: blurThen(() => api.sound.disable()) },
      api.sound.ready ? '🔊 Sound Is On' : '🔊 Sound On: Tap Anywhere To Start'));
  }
  if (state.resume) {
    controls.push(h('div', { class: 'resume' },
      h('button', { class: 'btn primary', type: 'button', onclick: blurThen(async () => {
        const r = await api.action('resume');
        if (!r.ok) api.flash(r.error);
      }) }, '↺ Resume Last Game'),
      h('span', { class: 'small' }, [state.resume.gameName, state.resume.teams.join(', ')].filter(Boolean).join(': ')),
      h('button', { class: 'btn ghost', type: 'button', onclick: blurThen(() => api.action('dismissResume')) }, 'Start Fresh')));
  }
  const s = g.settings;
  return h('div', { class: 'lobby' },
    h('div', { class: 'join-card' },
      h('p', { class: 'step' }, 'Scan To Join'),
      h('img', { class: 'qr', src: `${api.qrUrl}?u=${encodeURIComponent(state.joinUrl)}`, alt: 'QR code to join the game' }),
      h('p', { class: 'url' }, state.joinUrl.replace(/^https?:\/\//, '')),
      h('p', { class: 'small' }, 'No phone? The captain can add you.')),
    h('div', { class: 'lobby-side' },
      tvGamePicker(state, api),
      h('h2', null, n ? `Names For The Hat (${n})` : 'Nobody Yet'),
      h('ul', { class: ['lobby-teams', n > 6 && 'many'] },
        g.players.map((p) => h('li', null, who(p),
          state.teams.find((t) => t.id === p.id)?.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
          p.connected ? null : h('span', { class: 'tag away' }, 'Away')))),
      h('p', { class: 'status' }, need
        ? `Waiting for ${need} more ${need === 1 ? 'player' : 'players'}`
        : captain ? `${captain.name} (captain) starts the game` : 'Ready when you are'),
      h('p', { class: 'settings' }, `${plural(g.presentCount, 'present')}, numbered 1 to ${g.presentCount} · ${s.slips} slips each · ${stealRule(s.stealLimit)}`),
      h('div', { class: 'controls' }, controls)));
}

// ---- the draw -----------------------------------------------------------------------------

function draw(g) {
  const p = g.revealed ? player(g, g.current) : null;
  return h('div', { class: ['draw-view', g.revealed && 'revealed'] },
    p ? h('div', { class: 'name-slip slip' }, crown(p.colour), h('span', { class: 'slip-label' }, p.name)) : null,
    hat('hat big-hat'),
    h('p', { class: 'draw-text' }, p ? 'Come and get it!' : 'Who will it be?'));
}

// ---- a turn ----------------------------------------------------------------------------------

function turnBanner(g) {
  const p = player(g, g.current);
  const pile = g.presents.some((x) => x.holder == null);
  const loot = g.presents.some((x) => x.holder != null && x.holder !== g.current && !x.taped);
  return h('div', { class: 'omp-banner' },
    h('p', { class: 'turn-name' }, p ? crown(p.colour) : null, h('span', null, `It's ${p?.name ?? 'Nobody'}!`)),
    h('p', { class: 'turn-hint' }, pile && loot ? 'Take one from the pile, or steal one' : pile ? 'Take one from the pile' : 'The pile is empty: steal one'),
    g.remainingMs != null
      ? h('div', { class: 'countdown', role: 'timer' }, h('span', { class: 'secs' }, String(Math.ceil(g.remainingMs / 1000))), h('span', { class: 'unit' }, 'sec'))
      : null);
}

function resultBanner(g) {
  return h('div', { class: ['omp-banner', 'result', g.last?.type === 'steal' && 'is-steal'] },
    h('p', { class: 'turn-name', role: 'status' }, resultLine(g)),
    h('p', { class: 'turn-hint' }, extraLine(g)));
}

function extraLine(g) {
  const r = g.last;
  const p = r?.present ? g.presents[r.present - 1] : null;
  if (r?.type === 'steal' && p?.taped) return `Number ${r.present} is taped up now: it's safe.`;
  if (r?.type === 'take' && g.settings.opening === 'taken') return 'Open it!';
  if (!g.hatCount) return 'The hat is empty. Time to open the presents!';
  return 'The captain draws the next name.';
}

/** The pile, and what everybody has. */
function board(g) {
  const pile = heldBy(g, null);
  const now = g.current ?? g.last?.playerId;
  return h('div', { class: 'board' },
    h('div', { class: 'pile' },
      h('p', { class: 'board-title' }, 'The Pile', h('span', { class: 'n' }, String(pile.length))),
      h('div', { class: 'chips pile-chips' }, pile.length ? pile.map((p) => chip(p)) : h('span', { class: 'none' }, 'Empty'))),
    h('div', { class: 'cards' }, g.players.map((p) => playerCard(g, p, p.id === now))));
}

function playerCard(g, p, now) {
  const mine = g.phase === 'end' ? heldBy(g, p.id).map(settled) : heldBy(g, p.id);
  return h('div', { class: ['card', now && 'now'] },
    h('div', { class: 'card-top' }, who(p),
      p.connected ? null : h('span', { class: 'tag away' }, 'Away'),
      p.slips != null && g.phase !== 'end' ? h('span', { class: 'slip-count' }, plural(p.slips, 'slip')) : null),
    h('div', { class: 'chips' }, mine.length ? mine.map((x) => chip(x, x.number === g.last?.present ? 'just-moved' : '')) : h('span', { class: 'none' }, 'Nothing yet')));
}

// ---- opening and end ----------------------------------------------------------------------------

function opening(g) {
  const o = g.opening;
  if (o.leftovers) {
    return h('div', { class: 'opening-view' },
      parcel(null, 'parcel big'),
      h('div', null,
        h('p', { class: 'kicker' }, 'Last Of All'),
        h('p', { class: 'opening-name' }, 'The Leftovers'),
        h('div', { class: 'chips' }, o.leftovers.map((n) => chip(settled(g.presents[n - 1])))),
        h('p', { class: 'turn-hint' }, 'Nobody owns these. Open them for laughs!')));
  }
  const p = player(g, o.playerId);
  return h('div', { class: 'opening-view' },
    parcel(o.present, 'parcel big'),
    h('div', null,
      h('p', { class: 'kicker' }, 'Now Opening'),
      h('p', { class: 'opening-name' }, crown(p?.colour ?? 'gray'), h('span', null, p?.name ?? '')),
      h('p', { class: 'turn-hint' }, `Open number ${o.present}!`)));
}

function end(g) {
  const facts = [];
  if (g.thieves) facts.push(['Biggest Thief', g.thieves.ids.map((id) => nameOf(g, id)).join(' & '), plural(g.thieves.count, 'steal')]);
  if (g.mostWanted) {
    const many = g.mostWanted.numbers.length > 3;
    facts.push(['Most Wanted', many ? plural(g.mostWanted.numbers.length, 'present') : g.mostWanted.numbers.map((n) => `Number ${n}`).join(' & '),
      `stolen ${plural(g.mostWanted.count, 'time')}${g.mostWanted.numbers.length > 1 ? ' each' : ''}`]);
  }
  return [
    h('div', { class: 'omp-banner' },
      h('p', { class: 'turn-name' }, "That's Everything!"),
      facts.map(([a, b, c]) => h('p', { class: 'fact' }, h('strong', null, a), ` ${b} (${c})`))),
    h('div', { class: 'board no-pile' }, h('div', { class: 'cards' }, g.players.map((p) => playerCard(g, p, false)))),
  ];
}

// ---- fitting, clock and sound ----------------------------------------------------------------------

/** Shrink step by step until everything fits. Nothing goes below 28 px at 1080p. */
function fit(el) {
  const b = el.querySelector('.board');
  const area = el.querySelector('.tv-body');
  if (!b || !area) return;
  const over = () => b.scrollHeight > b.clientHeight + 1 || area.scrollHeight > area.clientHeight + 1
    || [...b.children].some((c) => c.scrollHeight > c.clientHeight + 1);
  el.classList.add('measuring'); // entrance animations move things, which would upset the sums
  for (let step = 0; step <= 4; step++) {
    el.dataset.fit = String(step);
    if (!over()) break;
  }
  el.classList.remove('measuring');
}

function startClock(snd) {
  clearInterval(clockTimer);
  if (deadline == null) return;
  const tick = () => {
    const secs = secondsLeft(deadline);
    const el = document.querySelector('.omp .countdown .secs');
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

function playSounds(a, state, snd) {
  const b = state.game;
  if (!a || !a.players || !snd.enabled) return;
  if (a.phase === 'lobby' && b.phase === 'lobby' && b.players.length > a.players.length) snd.play('join');
  if (b.phase === 'draw' && !b.revealed && !(a.phase === 'draw' && a.drawn === b.drawn)) snd.play('drumroll');
  if (b.revealed && !a.revealed) snd.play('reveal');
  if (a.phase !== 'result' && b.phase === 'result') {
    if (b.last?.type === 'take') snd.play('locked');
    if (b.last?.type === 'steal') {
      snd.play('steal');
      if (b.presents[b.last.present - 1]?.taped) snd.play('taped');
    }
  }
  if (b.phase === 'opening' && (a.phase !== 'opening' || b.step > a.step)) snd.play('pies');
  if (a.phase !== 'end' && b.phase === 'end') snd.play('winner');
}
