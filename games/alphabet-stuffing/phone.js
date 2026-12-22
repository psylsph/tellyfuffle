// Alphabet Stuffing: phone view. render(root, state, api) is called with every full state.
// Each screen is built once per phase and round; updates only touch its live parts, so the
// twelve answer boxes are never cleared, rebuilt or unfocused by a state update.

import { h, aiTag, teamLabel, crown, localDeadline, secondsLeft, ordinal } from '/js/lib.js';
import { gamePicker, themePicker, renameForm, removeTeams, aiLobbyButtons } from '/js/hub-ui.js';
import { startsWithLetter } from '/games/alphabet-stuffing/checking.js';

const MAX_ANSWER = 40;
let frame = null;
let screen = null;
let screenKey = '';

loadCss();

export function render(root, state, api) {
  if (!frame || !root.contains(frame.el)) {
    frame = buildFrame();
    root.replaceChildren(frame.el);
    screenKey = '';
  }
  const g = state.game;
  const key = `${g.phase}:${g.round}`;
  if (key !== screenKey) {
    screen?.destroy?.();
    screenKey = key;
    screen = SCREENS[g.phase](state, api);
    set(frame.main, screen.el);
    window.scrollTo(0, 0);
  }
  updateHeader(state);
  screen.update(state);
  set(frame.captain, captainMenu(state, api));
}

function loadCss() {
  if (document.getElementById('as-css')) return;
  document.head.append(h('link', { id: 'as-css', rel: 'stylesheet', href: '/games/alphabet-stuffing/client.css' }));
}

function set(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

function buildFrame() {
  const header = h('header', { class: 'me' });
  const warn = h('p', { class: 'warn', role: 'alert', hidden: true });
  const main = h('section', { class: 'screen as' });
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
    g.phase !== 'lobby' ? h('span', { class: 'points' }, `${g.totals[me.id] ?? 0} pts`) : null);
  frame.warn.hidden = !(me.captain && state.fewTeams);
  frame.warn.textContent = state.fewTeams
    ? `Fewer than ${state.minTeams} teams are connected. You can carry on, but it's more fun with more.`
    : '';
}

const teamOf = (state, id) => state.teams.find((t) => t.id === id);
const nameOf = (state, id) => teamLabel(teamOf(state, id)) || 'A team that left';

function who(team) {
  if (!team) return h('span', { class: 'who' }, 'A team that left');
  return h('span', { class: 'who' }, crown(team.colour), h('span', { class: 'name' }, team.name), aiTag(team));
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

function letterTile(letter, cls = '') {
  return h('div', { class: 'letter-tile ' + cls, 'aria-label': `The letter ${letter}` }, letter);
}

// ---- lobby ---------------------------------------------------------------------

function lobbyScreen(state, api) {
  const rename = renameForm(api);
  const status = h('p', { class: 'status' });
  const captainBox = h('div', { class: 'captain-box' });
  const el = h('div', { class: 'lobby' },
    h('h1', { class: 'big-msg' }, "You're In!"),
    status,
    rename.el,
    captainBox,
    h('details', { class: 'how', open: true },
      h('summary', null, 'How To Play'),
      h('ol', null,
        h('li', null, 'A letter comes up on the TV.'),
        h('li', null, 'Fill in one answer per category, each starting with that letter.'),
        h('li', null, 'An answer nobody else gave scores 2. An answer shared with another team scores 1.'),
        h('li', null, 'Most points after the last letter wins.'))));
  return {
    el,
    update(s) {
      const g = s.game;
      rename.update(s);
      const need = Math.max(0, s.minTeams - s.teams.length);
      status.textContent = need
        ? `Waiting for ${need} more team${need === 1 ? '' : 's'} to join.`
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
      set(captainBox,
        h('h2', null, 'Captain Controls'),
        gamePicker(s, api),
        themePicker(s, api),
        aiLobbyButtons(s, api),
        seg('Letters', 'rounds', [1, 3, 5], String),
        seg('Time Per Letter', 'minutes', [0, 3, 5, 10], (v) => (v ? `${v} min` : 'Unlimited')),
        s.resume ? h('div', { class: 'resume' },
          h('p', null, `A game from earlier can be resumed${s.resume.gameName ? ` (${s.resume.gameName})` : ''}: ${s.resume.teams.join(', ')}.`),
          button('↺ Resume Last Game', busy(() => api.action('resume')), 'primary'),
          button('Start Fresh Instead', busy(() => api.action('dismissResume')), 'ghost')) : null,
        button(need ? `Need ${need} More Team${need === 1 ? '' : 's'}` : 'Start The Game', busy(() => api.action('start')), 'big primary', { disabled: need > 0 }),
        removeTeams(s, api));
    },
  };
}

// ---- letter --------------------------------------------------------------------

function letterScreen(state, api) {
  const body = h('div', { class: 'letter-screen' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      set(body,
        h('p', { class: 'kicker' }, `Letter ${g.round} Of ${g.rounds}`),
        letterTile(g.letter, 'big'),
        s.you?.captain
          ? [
            button('↻ Redraw Letter', busy(() => api.action('redraw')), 'ghost'),
            button('Start The Round', busy(() => api.action('startClock')), 'big primary'),
          ]
          : h('p', { class: 'big-msg wait' }, 'Get ready…'),
        h('p', { class: 'small' }, g.settings.minutes
          ? `You'll have ${g.settings.minutes} minutes for ${g.categories.length} categories.`
          : `${g.categories.length} categories, and no time limit.`));
    },
  };
}

// ---- answering ---------------------------------------------------------------------

function answeringScreen(state, api) {
  const g = state.game;
  if (!g.playing) {
    return {
      el: h('div', { class: 'answering' },
        letterTile(g.letter, 'big'),
        h('p', { class: 'big-msg' }, "You'll join in from the next letter."),
        h('p', { class: 'small' }, 'Have a go in your head: watch the TV.')),
      update() {},
    };
  }
  const letter = g.letter;
  const cats = g.categories;
  let done = !!g.myDone;
  let draftTimer = null;
  let sent = JSON.stringify(g.myAnswers ?? []);

  const inputs = [];
  const warns = [];
  const fields = cats.map((c, i) => {
    const id = 'ans-' + i;
    const input = h('input', {
      id, type: 'text', maxlength: MAX_ANSWER, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words',
      spellcheck: false, enterkeyhint: i === cats.length - 1 ? 'done' : 'next', value: g.myAnswers?.[i] ?? '',
      'aria-describedby': id + '-warn',
    });
    const warn = h('p', { id: id + '-warn', class: 'letter-warn', role: 'status' });
    input.addEventListener('input', () => { checkOne(i); queueDraft(); });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (i < cats.length - 1) inputs[i + 1].focus();
      else input.blur();
    });
    inputs.push(input);
    warns.push(warn);
    return h('div', { class: 'field' },
      h('label', { for: id }, h('span', { class: 'num' }, String(i + 1)), c.name,
        c.firstOrLast ? h('span', { class: 'hint' }, ' (first or last word)') : null),
      input, warn);
  });

  function values() { return inputs.map((x) => x.value); }

  function checkOne(i) {
    const v = inputs[i].value;
    const bad = v.trim() && !startsWithLetter(v, letter, cats[i]);
    warns[i].textContent = bad ? `⚠ Doesn't start with ${letter}` : '';
    inputs[i].classList.toggle('bad', !!bad);
  }

  function sendDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    const now = JSON.stringify(values());
    if (now === sent) return undefined;
    sent = now;
    return api.action('draft', { answers: values(), quiet: true });
  }
  function queueDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(sendDraft, 300);
  }

  const doneBtn = h('button', { type: 'button', class: 'btn big primary done-btn' });
  doneBtn.addEventListener('click', async () => {
    clearTimeout(draftTimer);
    const want = !done;
    done = want;
    paint();
    if (want) document.activeElement?.blur?.();
    sent = JSON.stringify(values());
    const r = await api.action(want ? 'done' : 'undone', { answers: values() });
    if (!r.ok) { done = !want; paint(); }
  });

  const clock = h('span', { class: 'clock', role: 'timer' });
  const filled = h('span', { class: 'filled' });
  const others = h('p', { class: 'small others' });

  function paint() {
    for (const x of inputs) x.readOnly = done;
    doneBtn.textContent = done ? '✓ Done · Tap To Keep Writing' : "I'm Done";
    doneBtn.classList.toggle('primary', !done);
    doneBtn.classList.toggle('is-done', done);
    const n = values().filter((v) => v.trim()).length;
    filled.textContent = `${n}/${cats.length} filled`;
  }

  let deadline = null;
  const clockTimer = setInterval(paintClock, 250);
  function paintClock() {
    const secs = secondsLeft(deadline);
    if (secs == null) { clock.textContent = 'No Time Limit'; return; }
    clock.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    clock.classList.toggle('urgent', secs <= 15);
  }
  for (const x of inputs) x.addEventListener('input', paint);
  inputs.forEach((_, i) => checkOne(i));

  const el = h('div', { class: 'answering' },
    h('div', { class: 'answer-bar' }, letterTile(letter), h('div', { class: 'bar-info' }, clock, filled)),
    h('div', { class: 'fields' }, fields),
    others,
    h('div', { class: 'done-bar' }, doneBtn));
  paint();

  return {
    el,
    update(s) {
      deadline = localDeadline(s.game.remainingMs);
      paintClock();
      const serverDone = !!s.game.myDone;
      if (serverDone !== done && !inputs.includes(document.activeElement)) { done = serverDone; paint(); }
      const n = (s.game.done ?? []).length;
      others.textContent = `${n} of ${(s.game.players ?? []).length} teams done.`;
    },
    flush: sendDraft,
    destroy() {
      clearInterval(clockTimer);
      if (draftTimer) sendDraft();
    },
  };
}

// ---- review -------------------------------------------------------------------------

const STATUS_TEXT = { blank: 'No Answer', rejected: 'Rejected', valid: '' };

function reviewScreen(state, api) {
  const body = h('div', { class: 'review' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const rv = g.review;
      const me = s.you?.id;
      const captain = !!s.you?.captain;
      const groupSize = new Map();
      for (const r of rv.rows) if (r.status === 'valid') groupSize.set(r.group, (groupSize.get(r.group) ?? 0) + 1);
      const rows = rv.rows.map((r) => {
        const matched = r.status === 'valid' && groupSize.get(r.group) > 1;
        const tags = [];
        if (r.status !== 'valid') tags.push(h('span', { class: 'tag' }, r.reason === 'wrong-letter' ? `Not ${g.letter}` : STATUS_TEXT[r.status]));
        if (matched) tags.push(h('span', { class: 'tag' }, 'Matched'));
        if (r.same.length) tags.push(h('span', { class: 'tag same' }, 'Same?'));
        const controls = [];
        if (captain && r.status !== 'blank') {
          if (r.status === 'valid') controls.push(button('Reject', busy(() => api.action('reject', { teamId: r.teamId })), 'small danger'));
          else controls.push(button('Allow', busy(() => api.action('restore', { teamId: r.teamId })), 'small'));
          if (matched) controls.push(button('Pull Apart', busy(() => api.action('split', { teamId: r.teamId })), 'small ghost'));
          // One "Same as" button per group, naming everyone already in it.
          const byGroup = new Map();
          for (const other of r.same) {
            const g2 = rv.rows.find((x) => x.teamId === other)?.group;
            if (!byGroup.has(g2)) byGroup.set(g2, rv.rows.filter((x) => x.group === g2 && x.status === 'valid').map((x) => x.teamId));
          }
          for (const members of byGroup.values()) {
            const label = `Same As ${members.map((id) => nameOf(s, id)).join(' & ')}`;
            controls.push(button(label, busy(() => api.action('merge', { from: r.teamId, to: members[0] })), 'small ghost'));
          }
        }
        return h('li', { class: ['row', r.teamId === me && 'mine', r.status !== 'valid' && 'out'] },
          h('div', { class: 'row-top' },
            who(teamOf(s, r.teamId)),
            h('span', { class: 'pts' }, r.points ? `+${r.points}` : '0')),
          h('p', { class: 'answer' }, r.text.trim() ? r.text : '—'),
          tags.length ? h('div', { class: 'tags' }, tags) : null,
          controls.length ? h('div', { class: 'row-controls' }, controls) : null);
      });
      const last = rv.index >= rv.total - 1;
      set(body,
        h('p', { class: 'kicker' }, `Letter ${g.letter} · Category ${rv.index + 1} Of ${rv.total}`),
        h('h2', { class: 'cat-name' }, rv.category.name),
        h('ul', { class: 'rows' }, rows),
        captain
          ? [
            h('p', { class: 'small' }, 'Reject answers the room disagrees with. "Same?" marks answers one letter apart: join them if they really are the same.'),
            h('div', { class: 'row' },
              button('◂ Back', busy(() => api.action('reviewBack')), 'ghost', { disabled: rv.index === 0 }),
              last ? null : button('Next Category ▸', busy(() => api.action('reviewNext')), 'primary')),
            last ? button('Confirm Scores', busy(() => api.action('confirm')), 'big primary') : null,
          ]
          : h('p', { class: 'small wait' }, 'The captain is checking the answers with the room.'));
    },
  };
}

// ---- scores and winner ------------------------------------------------------------------

function scoresScreen(state, api) {
  const body = h('div', { class: 'scores' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const me = s.you?.id;
      const got = g.roundPoints?.[me] ?? 0;
      const lastRound = g.round >= g.rounds;
      set(body,
        h('p', { class: 'big-msg good' }, `+${got} point${got === 1 ? '' : 's'}`),
        h('p', { class: 'total' }, `Your total: ${g.totals[me] ?? 0}`),
        standings(s),
        s.you?.captain
          ? button(lastRound ? 'See The Winners' : 'Next Letter', busy(() => api.action('next')), 'big primary')
          : h('p', { class: 'small wait' }, 'Waiting for the captain…'));
    },
  };
}

function standings(s) {
  const g = s.game;
  const rows = s.teams.map((t) => ({ t, p: g.totals[t.id] ?? 0 })).sort((a, b) => b.p - a.p);
  return h('ol', { class: 'standings' }, rows.map(({ t, p }) => h('li', { class: t.id === s.you?.id && 'mine' },
    who(t), h('span', { class: 'pts' }, String(p)))));
}

function winnerScreen(state, api) {
  const body = h('div', { class: 'winner' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const me = s.you?.id;
      const mine = g.totals[me] ?? 0;
      const place = 1 + Object.values(g.totals).filter((p) => p > mine).length;
      const won = g.winners.includes(me);
      const names = g.winners.map((id) => nameOf(s, id));
      set(body,
        won
          ? h('p', { class: 'big-msg good' }, g.winners.length > 1 ? 'Joint winners! 🎉' : 'You won! 🎉')
          : h('p', { class: 'big-msg' }, names.length ? `${names.join(' and ')} won!` : 'Game Over'),
        h('p', null, `You came ${ordinal(place)} with ${mine} point${mine === 1 ? '' : 's'}.`),
        standings(s),
        s.you?.captain
          ? button('Play Again', busy(() => api.action('playAgain')), 'big primary')
          : h('p', { class: 'small wait' }, 'The captain can start another game.'));
    },
  };
}

// ---- captain menu ----------------------------------------------------------------------

const tools = h('details', { class: 'captain-tools' }, h('summary', null, 'Captain Tools'));

/** The captain can always end the round early, e.g. when there's no time limit. */
function finishButton(state, api) {
  const g = state.game;
  return button('Finish Round Now', busy(async () => {
    const waiting = state.teams.filter((t) => t.connected && g.players?.includes(t.id) && !g.done?.includes(t.id)).length;
    if (waiting > 0 && !confirm(`Still waiting for ${waiting} ${waiting === 1 ? 'team' : 'teams'}. Finish anyway?`)) return;
    await screen?.flush?.(); // the captain's own last few letters
    await api.action('close');
  }), 'finish');
}

function captainMenu(state, api) {
  const g = state.game;
  if (!state.you?.captain || g.phase === 'lobby') return null;
  const items = [];
  if (g.phase !== 'winner') {
    items.push(button('End The Game', busy(async () => {
      if (confirm('End the game now? Confirmed points count; the leaders win.')) await api.action('end');
    }), 'danger'));
  }
  items.push(removeTeams(state, api));
  tools.replaceChildren(tools.firstChild, ...items.filter(Boolean));
  return [g.phase === 'answering' ? finishButton(state, api) : null, tools];
}

const SCREENS = {
  lobby: lobbyScreen,
  letter: letterScreen,
  answering: answeringScreen,
  review: reviewScreen,
  scores: scoresScreen,
  winner: winnerScreen,
};
