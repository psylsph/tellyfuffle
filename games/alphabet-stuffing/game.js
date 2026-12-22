// Alphabet Stuffing: rules and phases. No I/O: categories and letters come from an injected
// config, time and randomness from ctx.

import { isBlank } from '../shared/text.js';
import { answerKey, startsWithLetter, nearMatch } from './checking.js';

export const ROUNDS = [1, 3, 5];
export const MINUTES = [0, 3, 5, 10]; // 0 = unlimited
export const MAX_ANSWER = 40;

/**
 * Review one category. Pure.
 * @param {object} p
 * @param {{teamId: string, text: string}[]} p.entries every playing team's answer, in team order
 * @param {string} p.letter
 * @param {{name: string, firstOrLast: boolean}} p.category
 * @param {{status?: Record<string, 'rejected'|'accepted'>, group?: Record<string, string>}} [p.overrides]
 *   the captain's decisions: reject or accept an answer, or put it in a group
 * @returns {{teamId, text, status: 'valid'|'rejected'|'blank', reason, group, points, same: string[]}[]}
 */
export function reviewCategory({ entries, letter, category, overrides = {} }) {
  const status = overrides.status ?? {};
  const groupOf = overrides.group ?? {};
  const rows = entries.map(({ teamId, text }) => {
    const blank = isBlank(text);
    let st = 'valid';
    let reason = null;
    if (blank) st = 'blank';
    else if (status[teamId] === 'rejected') { st = 'rejected'; reason = 'captain'; }
    else if (status[teamId] === 'accepted') st = 'valid';
    else if (!startsWithLetter(text, letter, category)) { st = 'rejected'; reason = 'wrong-letter'; }
    const key = blank ? null : answerKey(text);
    return {
      teamId, text: String(text ?? ''), status: st, reason, key,
      group: blank ? null : groupOf[teamId] ?? 'k:' + key, points: 0, same: [],
    };
  });

  const sizes = new Map();
  for (const r of rows) if (r.status === 'valid') sizes.set(r.group, (sizes.get(r.group) ?? 0) + 1);
  for (const r of rows) if (r.status === 'valid') r.points = sizes.get(r.group) === 1 ? 2 : 1;

  // "Same?" flags: valid answers one typo apart that are not already grouped together.
  for (const a of rows) {
    if (a.status !== 'valid') continue;
    for (const b of rows) {
      if (a === b || b.status !== 'valid' || a.group === b.group) continue;
      if (nearMatch(a.key, b.key)) a.same.push(b.teamId);
    }
  }
  return rows.map(({ key, ...r }) => r);
}

/** Every team on the top total. Ties are joint winners. */
export function jointWinners(totals) {
  const entries = Object.entries(totals);
  if (!entries.length) return [];
  const top = Math.max(...entries.map(([, p]) => p));
  return entries.filter(([, p]) => p === top).map(([id]) => id);
}

const CAPTAIN_ACTIONS = new Set([
  'settings', 'start', 'advance', 'redraw', 'startClock', 'close', 'reviewNext', 'reviewBack',
  'reject', 'restore', 'merge', 'split', 'confirm', 'next', 'playAgain', 'end',
]);

/**
 * @param {object} ctx hub context: teams(), isCaptain(id), changed(), now(), random(), scored(), minTeams
 * @param {object|null} saved a snapshot() result to resume from
 * @param {{categories(): {name, firstOrLast}[], letters(): string[]}} config
 */
export function createGame(ctx, saved, config) {
  let s = saved ? structuredClone(saved) : freshState();
  let timer = null;

  function freshState() {
    return {
      phase: 'lobby',
      settings: { rounds: 3, minutes: 0 },
      round: 0,
      letter: null,
      usedLetters: [],
      categories: [],
      letters: [],
      players: [],
      answers: {},
      done: [],
      deadline: null,
      reviewIndex: 0,
      overrides: [],
      roundPoints: {},
      totals: {},
      confirmedRound: 0,
      winners: [],
    };
  }

  const teamIds = () => ctx.teams().map((t) => t.id);
  const connectedIds = () => ctx.teams().filter((t) => t.connected).map((t) => t.id);

  function ensureTotals() {
    for (const id of teamIds()) if (!(id in s.totals)) s.totals[id] = 0;
  }

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function armTimer() {
    clearTimer();
    if (s.phase !== 'answering' || s.deadline == null) return;
    timer = setTimeout(() => { timer = null; tick(); }, Math.max(0, s.deadline - ctx.now()) + 20);
    timer.unref?.();
  }

  /** Check the clock. Called by the timer; tests call it after moving now(). */
  function tick() {
    if (s.phase === 'answering' && s.deadline != null && ctx.now() >= s.deadline) {
      closeAnswers();
      ctx.changed();
    } else armTimer();
  }

  function drawLetter(exclude = []) {
    const pool = s.letters.filter((l) => !s.usedLetters.includes(l) && !exclude.includes(l));
    const from = pool.length ? pool : s.letters.filter((l) => !exclude.includes(l));
    const list = from.length ? from : s.letters;
    return list[Math.floor(ctx.random() * list.length)] ?? 'A';
  }

  function newGame() {
    s.categories = config.categories();
    s.letters = config.letters();
    s.usedLetters = [];
    s.totals = {};
    s.round = 0;
    s.confirmedRound = 0;
    s.winners = [];
    ensureTotals();
    nextLetter();
  }

  function nextLetter() {
    s.round += 1;
    s.letter = drawLetter();
    s.players = teamIds();
    s.answers = {};
    s.done = [];
    s.overrides = s.categories.map(() => ({ status: {}, group: {} }));
    s.reviewIndex = 0;
    s.roundPoints = {};
    s.deadline = null;
    s.phase = 'letter';
  }

  function startClock() {
    s.usedLetters.push(s.letter);
    s.phase = 'answering';
    s.deadline = s.settings.minutes ? ctx.now() + s.settings.minutes * 60_000 : null;
    armTimer();
  }

  function closeAnswers() {
    clearTimer();
    s.deadline = null;
    s.reviewIndex = 0;
    s.phase = 'review';
  }

  function allDone() {
    const live = connectedIds().filter((id) => s.players.includes(id));
    return live.length > 0 && live.every((id) => s.done.includes(id));
  }

  function rowsFor(index) {
    const ids = teamIds();
    const entries = s.players.filter((id) => ids.includes(id))
      .map((id) => ({ teamId: id, text: s.answers[id]?.[index] ?? '' }));
    return reviewCategory({ entries, letter: s.letter, category: s.categories[index], overrides: s.overrides[index] });
  }

  function pointsForRound() {
    const pts = Object.fromEntries(s.players.map((id) => [id, 0]));
    s.categories.forEach((_, i) => {
      for (const r of rowsFor(i)) pts[r.teamId] = (pts[r.teamId] ?? 0) + r.points;
    });
    return pts;
  }

  /** Add the round's points to the totals: once per round, however often it's called. */
  function confirm() {
    s.roundPoints = pointsForRound();
    if (s.confirmedRound !== s.round) {
      ensureTotals();
      for (const [id, p] of Object.entries(s.roundPoints)) if (id in s.totals) s.totals[id] += p;
      s.confirmedRound = s.round;
    }
    s.phase = 'scores';
    ctx.scored?.();
  }

  function toLobby() {
    clearTimer();
    s = { ...freshState(), settings: s.settings };
    ensureTotals();
  }

  function cleanAnswers(list) {
    const n = s.categories.length;
    const arr = Array.isArray(list) ? list : [];
    return Array.from({ length: n }, (_, i) => {
      const v = typeof arr[i] === 'string' ? arr[i] : '';
      return [...v.replace(/[\u0000-\u001f\u007f]/g, '')].slice(0, MAX_ANSWER).join('');
    });
  }

  function catIndex(data) {
    const i = Number.isInteger(data.category) ? data.category : s.reviewIndex;
    return i >= 0 && i < s.categories.length ? i : -1;
  }

  function advance() {
    switch (s.phase) {
      case 'lobby': return start();
      case 'letter': startClock(); return true;
      case 'answering': closeAnswers(); return true;
      case 'review':
        if (s.reviewIndex < s.categories.length - 1) s.reviewIndex += 1;
        else confirm();
        return true;
      case 'scores': return next();
      case 'winner': toLobby(); return true;
    }
    return false;
  }

  function start() {
    if (s.phase !== 'lobby') return { error: 'The game has already started.' };
    if (ctx.teams().length < ctx.minTeams) return { error: `You need at least ${ctx.minTeams} teams to play.` };
    newGame();
    return true;
  }

  function next() {
    if (s.phase !== 'scores') return { error: 'Not now.' };
    if (s.round >= s.settings.rounds) {
      s.winners = jointWinners(s.totals);
      s.phase = 'winner';
    } else nextLetter();
    return true;
  }

  function action(teamId, type, data = {}) {
    if (teamId === 'tv') {
      if (!['advance', 'end'].includes(type)) return { error: 'Not allowed.' };
    } else if (CAPTAIN_ACTIONS.has(type) && !ctx.isCaptain(teamId)) {
      return { error: 'Only the captain can do that.' };
    }
    let r = true;
    switch (type) {
      case 'draft':
      case 'done':
      case 'undone': {
        if (s.phase !== 'answering') return { error: 'Answers are closed.' };
        if (!s.players.includes(teamId)) return { error: "You'll join in from the next letter." };
        if (data.answers !== undefined) s.answers[teamId] = cleanAnswers(data.answers);
        if (type === 'draft') return true; // drafts never broadcast
        if (type === 'done' && !s.done.includes(teamId)) s.done.push(teamId);
        if (type === 'undone') s.done = s.done.filter((id) => id !== teamId);
        if (allDone()) closeAnswers();
        break;
      }
      case 'settings':
        if (s.phase !== 'lobby') return { error: 'Settings can only change in the lobby.' };
        if (ROUNDS.includes(data.rounds)) s.settings.rounds = data.rounds;
        if (MINUTES.includes(data.minutes)) s.settings.minutes = data.minutes;
        break;
      case 'start': r = start(); break;
      case 'advance': r = advance(); break;
      case 'redraw':
        if (s.phase !== 'letter') return { error: 'The round has started: too late to redraw.' };
        s.letter = drawLetter([s.letter]);
        break;
      case 'startClock':
        if (s.phase !== 'letter') return { error: 'Not now.' };
        startClock();
        break;
      case 'close':
        if (s.phase !== 'answering') return { error: 'Not now.' };
        closeAnswers();
        break;
      case 'reviewNext':
        if (s.phase !== 'review') return { error: 'Not now.' };
        if (s.reviewIndex >= s.categories.length - 1) return { error: 'That was the last category.' };
        s.reviewIndex += 1;
        break;
      case 'reviewBack':
        if (s.phase !== 'review') return { error: 'Not now.' };
        if (s.reviewIndex === 0) return { error: 'This is the first category.' };
        s.reviewIndex -= 1;
        break;
      case 'reject':
      case 'restore': {
        if (s.phase !== 'review') return { error: 'Not now.' };
        const i = catIndex(data);
        if (i < 0 || !s.players.includes(data.teamId)) return { error: 'No such answer.' };
        s.overrides[i].status[data.teamId] = type === 'reject' ? 'rejected' : 'accepted';
        break;
      }
      case 'merge': {
        if (s.phase !== 'review') return { error: 'Not now.' };
        const i = catIndex(data);
        if (i < 0) return { error: 'No such category.' };
        const rows = rowsFor(i);
        const from = rows.find((x) => x.teamId === data.from);
        const to = rows.find((x) => x.teamId === data.to);
        if (!from || !to || !from.group || !to.group) return { error: 'Those answers have changed.' };
        if (from.group === to.group) return { error: 'Those are already together.' };
        for (const x of rows) if (x.group === from.group) s.overrides[i].group[x.teamId] = to.group;
        break;
      }
      case 'split': {
        if (s.phase !== 'review') return { error: 'Not now.' };
        const i = catIndex(data);
        if (i < 0 || !s.players.includes(data.teamId)) return { error: 'No such answer.' };
        s.overrides[i].group[data.teamId] = 'solo:' + data.teamId;
        break;
      }
      case 'confirm':
        if (s.phase !== 'review') return { error: 'Not now.' };
        confirm();
        break;
      case 'next': r = next(); break;
      case 'playAgain':
        if (s.phase !== 'winner') return { error: 'Not now.' };
        toLobby();
        break;
      case 'end':
        if (s.phase === 'lobby') return { error: 'No game to end.' };
        clearTimer();
        s.deadline = null;
        s.winners = jointWinners(s.totals);
        s.phase = 'winner';
        break;
      default:
        return { error: 'Unknown action.' };
    }
    if (r !== true) return r?.error ? r : { error: 'Not now.' };
    ctx.changed();
    return true;
  }

  function teamsChanged() {
    const ids = teamIds();
    ensureTotals();
    for (const id of Object.keys(s.totals)) if (!ids.includes(id)) delete s.totals[id];
    s.players = s.players.filter((id) => ids.includes(id));
    s.done = s.done.filter((id) => ids.includes(id));
    for (const id of Object.keys(s.answers)) if (!ids.includes(id)) delete s.answers[id];
    if (s.phase === 'answering' && allDone()) closeAnswers();
  }

  function viewFor(viewer) {
    const isTv = viewer === 'tv';
    const v = {
      phase: s.phase,
      settings: { ...s.settings },
      round: s.round,
      rounds: s.settings.rounds,
      categories: s.categories.map((c) => ({ ...c })),
      totals: { ...s.totals },
      winners: [...s.winners],
    };
    if (s.phase === 'lobby') return v;
    v.letter = s.letter;
    v.players = [...s.players];
    v.playing = !isTv && s.players.includes(viewer);
    if (s.phase === 'answering') {
      v.remainingMs = s.deadline == null ? null : Math.max(0, s.deadline - ctx.now());
      v.done = [...s.done];
      if (!isTv) {
        // Only this team's own answers, never anyone else's.
        v.myAnswers = cleanAnswers(s.answers[viewer]);
        v.myDone = s.done.includes(viewer);
      }
    }
    if (s.phase === 'review') {
      const i = s.reviewIndex;
      v.review = { index: i, total: s.categories.length, category: { ...s.categories[i] }, rows: rowsFor(i) };
      v.roundSoFar = pointsForRound();
    }
    if (s.phase === 'scores') v.roundPoints = { ...s.roundPoints };
    return v;
  }

  if (saved) armTimer();

  return {
    action,
    viewFor,
    teamsChanged,
    snapshot: () => structuredClone(s),
    destroy: clearTimer,
    tick,
    isLobby: () => s.phase === 'lobby',
    inGame: () => s.phase !== 'lobby',
    phase: () => s.phase,
  };
}
