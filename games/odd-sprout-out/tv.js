// Odd Sprout Out: TV view. render(root, state, api) is called with every full state.

import { h, crown, aiTag, teamLabel, pie, sprout, localDeadline, secondsLeft, ordinal, reducedMotion } from '/js/lib.js';
import { tvGamePicker } from '/js/hub-ui.js';

let prev = null;
let screenKey = '';
let deadline = null;
let lastTickSecond = null;
let clockTimer = null;
let stopArmedUntil = 0; // the Stop button needs a second tap within 4 seconds
let lastArgs = null;

export function render(root, state, api) {
  lastArgs = [root, state, api];
  const g = state.game;
  const key = `${g.phase}:${g.round}`;
  const fresh = key !== screenKey;
  screenKey = key;
  playSounds(prev, state, api.sound);

  const teams = new Map(state.teams.map((t) => [t.id, t]));
  let body;
  switch (g.phase) {
    case 'lobby': body = lobby(state, api); break;
    case 'question': body = question(state); break;
    case 'check': body = check(state, teams); break;
    case 'scores': body = scores(state, teams); break;
    case 'winner': body = winner(state, teams); break;
    default: body = h('p', null, 'Hmm.');
  }
  const screen = h('div', { class: ['tv-screen', 'phase-' + g.phase, fresh && !reducedMotion() && 'enter'] },
    topBar(state, api),
    h('section', { class: 'tv-body' }, body),
    g.phase === 'lobby' ? null : teamStrip(state),
  );
  root.replaceChildren(screen);
  if (g.phase === 'check') fitSlips(screen);

  deadline = g.phase === 'question' ? localDeadline(g.remainingMs) : null;
  if (fresh) lastTickSecond = null;
  startClock(api.sound);
  prev = state;
}

// ---- pieces ------------------------------------------------------------------

function topBar(state, api) {
  const g = state.game;
  const right = [];
  if (g.phase !== 'lobby' && g.round > 0 && g.phase !== 'winner') {
    right.push(h('span', { class: 'round' }, `Question ${g.round}`));
  }
  if (g.secondHelpings && ['question', 'check', 'scores'].includes(g.phase)) {
    right.push(h('span', { class: 'badge helpings' }, pie('pie-inline'), 'Second Helpings: 2 pies'));
  }
  if (g.phase !== 'lobby' && g.phase !== 'winner') {
    right.push(h('span', { class: 'target' }, `First to ${g.target}`, pie('pie-inline')));
  }
  if (['question', 'check', 'scores'].includes(g.phase)) right.push(stopButton(api));
  return h('header', { class: 'tv-top' },
    h('h1', { class: 'logo' + (g.phase === 'lobby' ? ' big' : '') }, 'Odd Sprout Out'),
    h('div', { class: 'tv-top-right' }, right),
  );
}

function stopButton(api) {
  const armed = Date.now() < stopArmedUntil;
  return h('button', {
    type: 'button',
    class: ['btn', 'stop', armed && 'armed'],
    'aria-label': armed ? 'Tap again to stop the game' : 'Stop the game',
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
  }, armed ? '■ Tap again to stop' : '■ Stop game');
}

function crownName(team, extra = {}) {
  if (!team) return h('span', { class: 'who gone' }, 'A team that left');
  return h('span', { class: ['who', !team.connected && 'away'], ...extra },
    crown(team.colour), h('span', { class: 'name' }, team.name), aiTag(team));
}

function teamStrip(state) {
  const g = state.game;
  const locked = new Set(g.lockedIn ?? []);
  const players = new Set(g.players ?? []);
  return h('footer', { class: ['team-strip', state.teams.length > 8 && 'compact'], 'aria-label': 'Teams' },
    state.teams.map((t) => {
      const pies = g.scores[t.id] ?? 0;
      const status = [];
      if (g.phase === 'question') {
        if (!players.has(t.id)) status.push(h('span', { class: 'tag' }, 'next round'));
        else if (locked.has(t.id)) status.push(h('span', { class: 'tag locked' }, '✓ In'));
        else status.push(h('span', { class: 'tag thinking' }, '…'));
      }
      if (!t.connected) status.push(h('span', { class: 'tag away' }, 'away'));
      return h('div', {
        class: ['chip', !t.connected && 'away', locked.has(t.id) && 'is-locked', g.sprout === t.id && 'has-sprout'],
      },
      crown(t.colour),
      h('span', { class: 'name' }, t.name),
      aiTag(t),
      h('span', { class: 'pies', 'aria-label': `${pies} pies` }, pie('pie-inline'), String(pies)),
      g.sprout === t.id ? h('span', { class: 'sprout-tag', title: 'Has the Sprout' }, sprout('sprout-inline'), 'Sprout') : null,
      status);
    }));
}

// ---- screens -------------------------------------------------------------------

function lobby(state, api) {
  const g = state.game;
  const n = state.teams.length;
  const need = Math.max(0, state.minTeams - n);
  const captain = state.teams.find((t) => t.captain);
  const qr = h('img', { class: 'qr', src: `${api.qrUrl}?u=${encodeURIComponent(state.joinUrl)}`, alt: 'QR code to join the game' });
  const status = need
    ? `Waiting for ${need} more team${need === 1 ? '' : 's'}`
    : captain ? `${captain.name} (captain) starts the game` : 'Ready when you are';

  const controls = [];
  controls.push(h('button', {
    type: 'button',
    class: ['btn', 'xmas', g.settings.christmas && 'on'],
    'aria-pressed': String(!!g.settings.christmas),
    onclick: async (e) => {
      e.currentTarget.blur();
      const r = await api.action('settings', { christmas: !g.settings.christmas });
      if (!r.ok) api.flash(r.error);
    },
  }, g.settings.christmas ? '🎄 Christmas questions only: On' : '🎄 Christmas questions only: Off'));
  if (!api.sound.enabled) {
    controls.push(h('button', { class: 'btn sound', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.enable(); api.sound.play('join'); } }, '🔊 Turn sound on'));
  } else {
    controls.push(h('button', { class: 'btn sound on', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.sound.disable(); } },
      api.sound.ready ? '🔊 Sound is on' : '🔊 Sound on: tap anywhere to start'));
  }
  if (state.resume) {
    const mins = Math.max(1, Math.round((Date.now() - state.resume.savedAt) / 60000));
    controls.push(h('div', { class: 'resume' },
      h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
        e.currentTarget.blur();
        const r = await api.action('resume');
        if (!r.ok) api.flash(r.error);
      } }, '↺ Resume last game'),
      h('span', { class: 'small' }, `${state.resume.teams.join(', ')} · saved ${mins < 90 ? mins + ' min' : Math.round(mins / 60) + ' h'} ago`),
      h('button', { class: 'btn ghost', type: 'button', onclick: (e) => { e.currentTarget.blur(); api.action('dismissResume'); } }, 'Start fresh'),
    ));
  }

  return h('div', { class: 'lobby' },
    h('div', { class: 'join-card' },
      h('p', { class: 'step' }, 'Scan to join'),
      qr,
      h('p', { class: 'url' }, state.joinUrl.replace(/^https?:\/\//, '')),
      h('p', { class: 'small' }, 'Same Wi-Fi, then pick a team name.'),
    ),
    h('div', { class: 'lobby-side' },
      tvGamePicker(state, api),
      h('h2', null, n ? `Round the table (${n}/${state.maxTeams})` : 'No teams yet'),
      h('ul', { class: ['lobby-teams', n > 6 && 'many'] },
        state.teams.map((t) => h('li', { class: !t.connected && 'away' },
          crownName(t),
          t.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
          !t.connected ? h('span', { class: 'tag away' }, 'away') : null,
        )),
      ),
      h('p', { class: 'status' }, status),
      h('p', { class: 'settings' }, `First to ${g.settings.target} mince pies · `,
        g.settings.answerTime ? `${g.settings.answerTime} seconds to answer` : 'No time limit',
        g.settings.christmas ? ' · Christmas questions only 🎄' : '',
        state.games?.length > 1 ? ' · tap a game above, or the captain picks on their phone' : ''),
      h('div', { class: 'controls' }, controls),
    ),
  );
}

function question(state) {
  const g = state.game;
  const locked = (g.lockedIn ?? []).length;
  const total = (g.players ?? []).length;
  return h('div', { class: 'question' },
    g.secondHelpings ? h('p', { class: 'banner' }, 'Second Helpings! The top answer is worth 2 pies') : null,
    h('p', { class: 'q-text' }, g.question),
    h('div', { class: 'q-foot' },
      g.remainingMs != null
        ? h('div', { class: 'countdown', role: 'timer', 'aria-live': 'off' }, h('span', { class: 'secs' }, String(Math.ceil(g.remainingMs / 1000))), h('span', { class: 'unit' }, 'sec'))
        : h('div', { class: 'countdown off' }, h('span', { class: 'unit' }, 'No time limit')),
      h('p', { class: 'answered' }, `${locked} of ${total} locked in`),
    ),
  );
}

function slip(group, teams, extra = {}) {
  return h('div', { class: ['slip', extra.cls], dataset: { size: String(group.members.length) } },
    h('p', { class: 'slip-label' }, group.label),
    h('span', { class: 'count', 'aria-label': `${group.members.length} teams` }, '×' + group.members.length),
    h('div', { class: 'slip-teams' }, group.members.map((m) => crownName(teams.get(m.teamId)))),
    extra.after ?? null,
  );
}

function check(state, teams) {
  const g = state.game;
  const groups = [...g.groups].sort((a, b) => b.members.length - a.members.length);
  return h('div', { class: 'check' },
    h('p', { class: 'q-small' }, g.question),
    h('div', { class: 'slips' },
      groups.map((gr) => slip(gr, teams))),
    g.blanks.length
      ? h('p', { class: 'blanks' }, 'No answer: ', g.blanks.map((id) => crownName(teams.get(id))))
      : null,
    h('p', { class: 'hint' }, 'The captain can join or split answers, then serves the pies.'),
  );
}

function scores(state, teams) {
  const g = state.game;
  const r = g.result;
  const items = [];
  if (r.topTeams.length) {
    items.push(h('div', { class: 'top-answer' },
      h('p', { class: 'kicker' }, 'Top answer'),
      h('div', { class: 'slip winner-slip' }, h('p', { class: 'slip-label' }, r.topAnswer)),
      h('p', { class: 'awarded' },
        h('span', { class: 'pie-row' }, Array.from({ length: r.pies }, () => pie('pie-big'))),
        `+${r.pies} pie${r.pies > 1 ? 's' : ''} each for `,
        r.topTeams.map((id) => crownName(teams.get(id)))),
    ));
  } else {
    items.push(h('div', { class: 'top-answer none' },
      h('p', { class: 'kicker' }, 'No top answer'),
      h('p', { class: 'awarded' }, NO_TOP[r.noTop] ?? NO_TOP.tie)));
  }
  items.push(sproutNews(r, teams));
  if (g.nextSecondHelpings && !r.winner) items.push(h('p', { class: 'banner small' }, 'Next up: Second Helpings! Worth 2 pies.'));
  if (r.winner) items.push(h('p', { class: 'banner' }, `${teamLabel(teams.get(r.winner)) || 'Someone'} has won!`));
  return h('div', { class: 'scores' }, items, leaderboard(state, teams, 6));
}

const NO_TOP = {
  none: 'Nobody answered, so nobody gets a pie.',
  single: 'Only one answer came in. A pie needs at least two matching answers.',
  different: 'Everyone said something different, so nobody gets a pie.',
  tie: 'It was a tie for the top answer, so nobody gets a pie this time.',
};

function sproutNews(r, teams) {
  const name = (id) => teamLabel(teams.get(id)) || 'A team';
  let msg;
  if (r.sproutEaten) msg = `${name(r.sproutFrom)} gave the top answer twice running and ate the Sprout! It goes back to the table.`;
  else if (r.sproutTo && r.sproutTo !== r.sproutFrom) {
    msg = r.sproutFrom
      ? `${name(r.sproutTo)} was the odd one out and takes the Sprout from ${name(r.sproutFrom)}.`
      : `${name(r.sproutTo)} was the odd one out and takes the Sprout.`;
  } else if (r.sproutTo) {
    msg = r.streak === 1
      ? `${name(r.sproutTo)} still has the Sprout. One more top answer and they eat it!`
      : `${name(r.sproutTo)} still has the Sprout.`;
  } else msg = 'The Sprout stays on the table.';
  return h('div', { class: ['sprout-news', r.sproutTo !== r.sproutFrom && 'moved'] }, sprout('sprout-big'), h('p', null, msg));
}

function leaderboard(state, teams, limit = 12) {
  const g = state.game;
  const rows = state.teams
    .map((t) => ({ t, pies: g.scores[t.id] ?? 0 }))
    .sort((a, b) => b.pies - a.pies);
  let place = 0;
  let last = null;
  return h('ol', { class: ['table', rows.length > limit && 'compact'] },
    rows.map(({ t, pies }, i) => {
      if (pies !== last) { place = i + 1; last = pies; }
      return h('li', { class: [g.winner === t.id && 'champ'] },
        h('span', { class: 'place' }, ordinal(place)),
        crownName(t),
        g.sprout === t.id ? h('span', { class: 'sprout-tag icon', title: 'Has the Sprout', 'aria-label': 'Has the Sprout' }, sprout('sprout-inline')) : null,
        h('span', { class: 'pies' }, pie('pie-inline'), String(pies)));
    }));
}

function winner(state, teams) {
  const g = state.game;
  const w = g.winner ? teams.get(g.winner) : null;
  return h('div', { class: 'winner' },
    w
      ? h('div', { class: 'champion' },
        crown(w.colour, 'crown huge'),
        h('p', { class: 'kicker' }, 'Pie champions'),
        h('p', { class: 'champ-name' }, teamLabel(w)),
        h('p', { class: 'small' }, `${g.scores[w.id] ?? 0} mince pies, and no Sprout in sight.`))
      : h('div', { class: 'champion' }, h('p', { class: 'champ-name' }, 'Game over'), h('p', { class: 'small' }, 'No outright winner this time.')),
    leaderboard(state, teams),
    h('p', { class: 'hint' }, 'The captain can play again with the same teams.'),
  );
}

const refit = () => { const sc = document.querySelector('.tv-screen.phase-check'); if (sc) fitSlips(sc); };
window.addEventListener('resize', refit);
document.fonts?.ready.then(refit);

/** Shrink the answer slips a step at a time until they all fit. Never below the minimum size. */
function fitSlips(screen) {
  const slips = screen.querySelector('.slips');
  if (!slips) return;
  // Level 4 also hides the team strip: during the check every team is already named on a slip.
  for (let level = 0; level <= 4; level++) {
    slips.dataset.fit = String(level);
    screen.dataset.fit = String(level);
    if (slips.scrollHeight <= slips.clientHeight + 1) return;
  }
}

// ---- clock and sound ---------------------------------------------------------------

function startClock(snd) {
  clearInterval(clockTimer);
  if (deadline == null) return;
  const tick = () => {
    const secs = secondsLeft(deadline);
    const el = document.querySelector('.countdown .secs');
    if (el) {
      el.textContent = String(secs);
      el.parentElement.classList.toggle('urgent', secs <= 5);
    }
    if (secs <= 5 && secs > 0 && secs !== lastTickSecond) {
      lastTickSecond = secs;
      snd.play('tick');
    }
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
  if (a.phase === 'question' && b.phase === 'question' && a.round === b.round
    && (b.lockedIn?.length ?? 0) > (a.lockedIn?.length ?? 0)) snd.play('locked');
  if (a.phase !== 'scores' && b.phase === 'scores' && b.result) {
    if (b.result.topTeams.length) snd.play('pies');
    const moved = b.result.sproutTo && b.result.sproutTo !== b.result.sproutFrom;
    if (moved) setTimeout(() => snd.play('sprout'), 900);
    else if (b.result.sproutEaten) setTimeout(() => snd.play('eaten'), 900);
  }
  if (a.phase !== 'winner' && b.phase === 'winner' && b.winner) snd.play('winner');
}
