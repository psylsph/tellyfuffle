// Odd Sprout Out: phone view. render(root, state, api) is called with every full state.
// Each screen is built once per phase and round, then only its live parts are updated,
// so a state update never rebuilds or clears a text box someone is typing in.

import { h, aiTag, teamLabel, crown, pie, sprout, localDeadline, secondsLeft, ordinal } from '/js/lib.js';
import { gamePicker, themePicker, aiLobbyButtons } from '/js/hub-ui.js';

const MAX_ANSWER = 40;
const NO_TOP = {
  none: 'Nobody answered: no pies.',
  single: 'Only one answer: a pie needs two that match.',
  different: 'All different: nobody scores.',
  tie: 'A tie: nobody scores.',
};

/** replaceChildren, skipping null and false. */
function set(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}
let frame = null;
let screen = null;
let screenKey = '';
let selectedGroup = null;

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
    selectedGroup = null;
    screen = SCREENS[g.phase](state, api);
    set(frame.main, screen.el);
    window.scrollTo(0, 0);
  }
  updateHeader(state);
  screen.update(state);
  set(frame.captain, ...captainMenu(state, api));
}

function buildFrame() {
  const header = h('header', { class: 'me' });
  const warn = h('p', { class: 'warn', role: 'alert', hidden: true });
  const main = h('section', { class: 'screen' });
  const captain = h('div', { class: 'captain-menu' });
  const el = h('div', { class: 'frame' }, header, warn, main, captain);
  return { el, header, main, captain, warn };
}

function updateHeader(state) {
  const me = state.you;
  const g = state.game;
  if (!me) return;
  const pies = g.scores[me.id] ?? 0;
  set(frame.header, 
    crown(me.colour),
    h('span', { class: 'my-name' }, me.name),
    me.captain ? h('span', { class: 'tag captain' }, 'Captain') : null,
    g.phase !== 'lobby' ? h('span', { class: 'pies' }, pie('pie-inline'), String(pies)) : null,
    g.sprout === me.id ? h('span', { class: 'sprout-tag' }, sprout('sprout-inline'), 'Sprout') : null,
  );
  frame.warn.hidden = !(me.captain && state.fewTeams);
  frame.warn.textContent = state.fewTeams
    ? `Fewer than ${state.minTeams} teams are connected. You can carry on, but it's more fun with more.`
    : '';
}

const teamName = (state, id) => teamLabel(state.teams.find((t) => t.id === id)) || 'A team that left';
const teamOf = (state, id) => state.teams.find((t) => t.id === id);

function who(team) {
  if (!team) return h('span', { class: 'who' }, 'A team that left');
  return h('span', { class: 'who' }, crown(team.colour), h('span', { class: 'name' }, team.name), aiTag(team));
}

function button(label, onclick, cls = '', attrs = {}) {
  return h('button', { type: 'button', class: 'btn ' + cls, onclick, ...attrs }, label);
}

/** Disable a button while its action is in flight. */
function busy(fn) {
  return async (e) => {
    const b = e.currentTarget;
    if (b.disabled) return;
    b.disabled = true;
    try { await fn(e); } finally { b.disabled = false; }
  };
}

// ---- lobby -------------------------------------------------------------------------

function lobbyScreen(state, api) {
  const nameInput = h('input', {
    id: 'rename', type: 'text', maxlength: 40, autocomplete: 'off', autocapitalize: 'words',
    enterkeyhint: 'done', value: state.you?.name ?? '',
  });
  let editing = false;
  nameInput.addEventListener('focus', () => { editing = true; });
  nameInput.addEventListener('blur', () => { editing = false; });
  const renameForm = h('form', {
    class: 'rename',
    async onsubmit(e) {
      e.preventDefault();
      const r = await api.action('rename', { name: nameInput.value });
      if (r.ok) { nameInput.blur(); api.toast('Name changed.'); }
    },
  }, h('label', { for: 'rename' }, 'Team Name'), h('div', { class: 'row' }, nameInput, h('button', { type: 'submit', class: 'btn' }, 'Change')));

  const status = h('p', { class: 'status' });
  const captainBox = h('div', { class: 'captain-box' });
  const el = h('div', { class: 'lobby' },
    h('h1', { class: 'big-msg' }, "You're In!"),
    status,
    renameForm,
    captainBox,
    h('details', { class: 'how', open: true },
      h('summary', null, 'How To Play'),
      h('ol', null,
        h('li', null, 'Everyone answers the question on the TV.'),
        h('li', null, 'Match the most popular answer to win a mince pie.'),
        h('li', null, 'If you are the only team on your own, you get the Sprout. You can\'t win while you hold it.'),
        h('li', null, 'Every fourth question is Second Helpings: 2 pies.'),
        h('li', null, 'Give the top answer twice running to eat the Sprout and get rid of it.'))),
  );

  return {
    el,
    update(s) {
      const g = s.game;
      if (!editing) nameInput.value = s.you?.name ?? '';
      const n = s.teams.length;
      const need = Math.max(0, s.minTeams - n);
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
      const items = [
        h('h2', null, 'Captain Controls'),
        gamePicker(s, api),
        themePicker(s, api),
        aiLobbyButtons(s, api),
        seg('Mince Pies To Win', 'target', [5, 8, 12], String),
        seg('Time To Answer', 'answerTime', [0, 30, 60, 90], (v) => (v ? `${v}s` : 'Unlimited')),
        seg('Questions', 'christmas', [false, true], (v) => (v ? 'Christmas Only 🎄' : 'All')),
      ];
      if (s.resume) {
        items.push(h('div', { class: 'resume' },
          h('p', null, `A game from earlier can be resumed: ${s.resume.teams.join(', ')}.`),
          button('↺ Resume Last Game', busy(() => api.action('resume')), 'primary'),
          button('Start Fresh Instead', busy(() => api.action('dismissResume')), 'ghost')));
      }
      items.push(button(need ? `Need ${need} More Team${need === 1 ? '' : 's'}` : 'Start The Game', busy(() => api.action('start')), 'big primary', { disabled: need > 0 }));
      items.push(teamList(s, api));
      set(captainBox, ...items);
    },
  };
}

// Menus that must stay open across state updates are kept, and only their contents refreshed.
const kept = new Map();
function keptDetails(key, summary, cls) {
  if (!kept.has(key)) kept.set(key, h('details', { class: cls }, h('summary', null, summary)));
  return kept.get(key);
}
function fill(details, items) {
  details.replaceChildren(details.firstChild, ...items.filter(Boolean));
  return details;
}

function teamList(state, api) {
  const others = state.teams.filter((t) => t.id !== state.you?.id);
  if (!others.length) return null;
  return fill(keptDetails('remove', 'Remove A Team', 'remove-teams'), [
    h('ul', null, others.map((t) => h('li', null,
      who(t),
      t.connected ? null : h('span', { class: 'tag away' }, 'Away'),
      button('Remove', busy(async () => {
        if (confirm(`Remove ${t.name} from the game?`)) await api.action('removeTeam', { teamId: t.id });
      }), 'danger small'),
    ))),
  ]);
}

// ---- question --------------------------------------------------------------------------

function questionScreen(state, api) {
  const g = state.game;
  if (!g.playing) {
    return {
      el: h('div', { class: 'question' },
        h('p', { class: 'q-text' }, g.question),
        h('p', { class: 'big-msg' }, "You'll join in from the next question."),
        h('p', { class: 'small' }, 'Have a think anyway: watch the TV.')),
      update() {},
    };
  }
  const mine = g.myAnswer ?? { text: '', locked: false };
  let locked = mine.locked;
  let draftTimer = null;
  let sentText = mine.text;

  const input = h('input', {
    id: 'answer', type: 'text', maxlength: MAX_ANSWER, autocomplete: 'off', autocorrect: 'on',
    autocapitalize: 'sentences', spellcheck: true, enterkeyhint: 'done', value: mine.text,
    placeholder: 'Your Answer', 'aria-label': 'Your Answer',
  });
  const counter = h('span', { class: 'counter' });
  const lockBtn = h('button', { type: 'button', class: 'btn big primary lock' });
  const clock = h('p', { class: 'clock', role: 'timer' });
  const note = h('p', { class: 'small note' });

  function sendDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (input.value === sentText) return undefined;
    sentText = input.value;
    return api.action('draft', { text: input.value, quiet: true });
  }
  input.addEventListener('input', () => {
    counter.textContent = `${[...input.value].length}/${MAX_ANSWER}`;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(sendDraft, 300);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!locked) lockIn(); }
  });

  async function lockIn() {
    clearTimeout(draftTimer);
    if (!input.value.trim()) { api.toast('Type an answer first.'); input.focus(); return; }
    sentText = input.value;
    locked = true;
    paint();
    input.blur();
    const r = await api.action('lock', { text: input.value });
    if (!r.ok) { locked = false; paint(); }
  }
  async function change() {
    locked = false;
    paint();
    input.focus();
    await api.action('unlock', { quiet: true });
  }
  lockBtn.addEventListener('click', () => (locked ? change() : lockIn()));

  function paint() {
    input.readOnly = locked;
    input.classList.toggle('locked', locked);
    lockBtn.textContent = locked ? '✓ Locked In · Tap To Change' : 'Lock It In';
    lockBtn.classList.toggle('primary', !locked);
    lockBtn.classList.toggle('done', locked);
    note.textContent = locked
      ? 'Locked in. You can still change it until the question closes.'
      : 'Unlocked answers still count when the question closes.';
    counter.textContent = `${[...input.value].length}/${MAX_ANSWER}`;
  }

  let deadline = null;
  const clockTimer = setInterval(() => paintClock(), 250);
  function paintClock() {
    const secs = secondsLeft(deadline);
    clock.textContent = secs == null ? 'No Time Limit' : `${secs} second${secs === 1 ? '' : 's'} left`;
    clock.classList.toggle('urgent', secs != null && secs <= 5);
  }

  const el = h('div', { class: 'question' },
    g.secondHelpings ? h('p', { class: 'banner' }, 'Second Helpings: worth 2 pies!') : null,
    h('p', { class: 'q-text' }, g.question),
    h('div', { class: 'answer-box' }, input, counter),
    lockBtn,
    note,
    clock,
  );
  paint();

  return {
    el,
    update(s) {
      deadline = localDeadline(s.game.remainingMs);
      paintClock();
      // The server is the source of truth for the lock, but never touch the text.
      const serverLocked = !!s.game.myAnswer?.locked;
      if (serverLocked !== locked && document.activeElement !== input) {
        locked = serverLocked;
        paint();
      }
    },
    flush: sendDraft,
    destroy() {
      clearInterval(clockTimer);
      if (draftTimer) sendDraft();
    },
  };
}

// ---- check -------------------------------------------------------------------------------

function checkScreen(state, api) {
  const body = h('div', { class: 'check' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const mine = g.myAnswer;
      const head = [
        h('p', { class: 'q-small' }, g.question),
        h('p', { class: 'kicker' }, 'Your Answer'),
        mine && mine.trim() ? h('div', { class: 'slip' }, h('p', { class: 'slip-label' }, mine)) : h('p', { class: 'small' }, 'You didn\'t answer this one.'),
      ];
      if (!s.you?.captain) {
        set(body, ...head, h('p', { class: 'big-msg wait' }, 'The captain is checking the answers…'));
        return;
      }
      if (selectedGroup && !g.groups.some((gr) => gr.id === selectedGroup)) selectedGroup = null;
      const help = selectedGroup
        ? 'Now tap the group to join it to, or tap it again to cancel.'
        : 'Same answer in two groups? Tap one, then the other, to join them.';
      const cards = g.groups.map((gr) => {
        const sel = gr.id === selectedGroup;
        return h('div', { class: ['group', sel && 'selected'] },
          h('button', {
            type: 'button',
            class: 'group-head',
            'aria-pressed': String(sel),
            onclick: busy(async () => {
              if (!selectedGroup) { selectedGroup = gr.id; screen.update(s); return; }
              if (selectedGroup === gr.id) { selectedGroup = null; screen.update(s); return; }
              const from = selectedGroup;
              selectedGroup = null;
              await api.action('merge', { from, to: gr.id });
            }),
          },
          h('span', { class: 'slip-label' }, gr.label),
          h('span', { class: 'count' }, `×${gr.members.length}`),
          sel ? h('span', { class: 'tag' }, 'Selected') : null),
          h('ul', { class: 'members' }, gr.members.map((m) => h('li', null,
            who(teamOf(s, m.teamId)),
            h('span', { class: 'raw' }, `“${m.text}”`),
            gr.members.length > 1
              ? button('Pull Out', busy(() => api.action('split', { teamId: m.teamId })), 'small ghost')
              : null))));
      });
      set(body, 
        ...head,
        h('h2', null, 'Check The Answers'),
        h('p', { class: 'small' }, help),
        h('div', { class: 'groups' }, cards),
        g.blanks.length ? h('p', { class: 'small' }, 'No answer: ' + g.blanks.map((id) => teamName(s, id)).join(', ')) : null,
        h('div', { class: 'row' },
          button('Reset', busy(() => { selectedGroup = null; return api.action('reset'); }), 'ghost'),
          button('Skip Question', busy(async () => {
            if (confirm('Skip this question? Nobody scores.')) await api.action('skip');
          }), 'ghost')),
        button('Serve The Pies', busy(() => api.action('serve')), 'big primary'),
      );
    },
  };
}

// ---- scores ----------------------------------------------------------------------------------

function scoresScreen(state, api) {
  const body = h('div', { class: 'scores' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const r = g.result;
      const me = s.you?.id;
      const got = r.awarded?.[me] ?? 0;
      const lines = [];
      if (got) lines.push(h('p', { class: 'big-msg good' }, h('span', { class: 'pie-row' }, Array.from({ length: got }, () => pie('pie-big'))), `+${got} pie${got > 1 ? 's' : ''}!`));
      else lines.push(h('p', { class: 'big-msg' }, r.topTeams.length ? 'No pie this time.' : NO_TOP[r.noTop] ?? NO_TOP.tie));
      if (r.topAnswer) lines.push(h('p', null, 'Top Answer: ', h('strong', null, r.topAnswer)));
      if (r.sproutTo === me && r.sproutFrom !== me) lines.push(h('p', { class: 'sprout-msg' }, sprout('sprout-big'), "You were the odd one out. You've got the Sprout!"));
      else if (r.sproutTo === me && r.streak === 0 && r.sproutFrom === me) lines.push(h('p', { class: 'sprout-msg' }, sprout('sprout-big'), 'Odd one out again: the Sprout stays with you.'));
      else if (r.sproutTo === me) lines.push(h('p', { class: 'sprout-msg' }, sprout('sprout-big'), r.streak === 1 ? 'Top answer once more and you eat the Sprout!' : 'You still have the Sprout.'));
      else if (r.sproutEaten && r.sproutFrom === me) lines.push(h('p', { class: 'sprout-msg good' }, 'You ate the Sprout! You can win again.'));
      lines.push(h('p', { class: 'total' }, `You have ${g.scores[me] ?? 0} of ${g.target} mince pies.`));
      if (g.nextSecondHelpings && !r.winner) lines.push(h('p', { class: 'banner' }, 'Next up: Second Helpings!'));
      if (s.you?.captain) {
        lines.push(button(r.winner ? 'See The Winner' : 'Next Question', busy(() => api.action('next')), 'big primary'));
      } else {
        lines.push(h('p', { class: 'small wait' }, 'Waiting for the captain…'));
      }
      set(body, ...lines);
    },
  };
}

// ---- winner -------------------------------------------------------------------------------------

function winnerScreen(state, api) {
  const body = h('div', { class: 'winner' });
  return {
    el: body,
    update(s) {
      const g = s.game;
      const me = s.you?.id;
      const mine = g.scores[me] ?? 0;
      const place = 1 + Object.values(g.scores).filter((p) => p > mine).length;
      const won = g.winner === me;
      set(body, 
        won ? h('p', { class: 'big-msg good' }, 'You won! 🎉') : h('p', { class: 'big-msg' }, g.winner ? `${teamName(s, g.winner)} won!` : 'Game Over'),
        h('p', null, `You came ${ordinal(place)} with ${mine} mince pie${mine === 1 ? '' : 's'}.`),
        s.you?.captain
          ? button('Play Again', busy(() => api.action('playAgain')), 'big primary')
          : h('p', { class: 'small wait' }, 'The captain can start another game.'),
      );
    },
  };
}

// ---- captain menu ---------------------------------------------------------------------------------

/** The captain can always end the round early, e.g. when there's no time limit. */
function finishButton(state, api) {
  const g = state.game;
  return button('Finish Question Now', busy(async () => {
    const waiting = state.teams.filter((t) => t.connected && g.players?.includes(t.id) && !g.lockedIn?.includes(t.id)).length;
    if (waiting > 0 && !confirm(`Still waiting for ${waiting} ${waiting === 1 ? 'team' : 'teams'}. Finish anyway?`)) return;
    await screen?.flush?.(); // the captain's own last few letters
    await api.action('close');
  }), 'finish');
}

function captainMenu(state, api) {
  const g = state.game;
  if (!state.you?.captain || g.phase === 'lobby') return [];
  const items = [];
  if (g.phase === 'question') {
    items.push(button('Skip Question', busy(async () => {
      if (confirm('Skip this question? Nobody scores.')) await api.action('skip');
    }), 'ghost'));
  }
  if (g.phase !== 'winner') {
    items.push(button('End The Game', busy(async () => {
      if (confirm('End the game now? The current leader wins.')) await api.action('end');
    }), 'danger'));
  }
  items.push(teamList(state, api));
  return [g.phase === 'question' ? finishButton(state, api) : null, fill(keptDetails('tools', 'Captain Tools', 'captain-tools'), items)];
}

const SCREENS = {
  lobby: lobbyScreen,
  question: questionScreen,
  check: checkScreen,
  scores: scoresScreen,
  winner: winnerScreen,
};
