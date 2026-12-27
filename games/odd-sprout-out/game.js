// Odd Sprout Out: rules and phases. No I/O: questions come from an injected deck,
// time and randomness from ctx.

import { groupAnswers, groupLabel, suggestPairs, pairKey } from './matching.js';

export const TARGETS = [5, 8, 12];
export const ANSWER_TIMES = [0, 30, 60, 90]; // 0 = unlimited
export const MAX_ANSWER = 40;

/**
 * Score one round. Pure.
 * @param {object} p
 * @param {string[][]} p.groups non-blank groups of team ids
 * @param {Record<string, number>} p.scores pies before the round
 * @param {string|null} p.sprout current holder
 * @param {number} p.streak holder's top-answer streak
 * @param {number} p.pies pies per top-answer team (1, or 2 on Second Helpings)
 * @param {number} p.target pies needed to win
 * @returns {{scores, sprout, streak, topTeams, awarded, sproutFrom, sproutTo, sproutEaten, winner}}
 */
export function scoreRound({ groups, scores, sprout, streak, pies, target }) {
  const next = { ...scores };
  const sizes = groups.map((g) => g.length);
  const max = sizes.length ? Math.max(...sizes) : 0;
  const largest = groups.filter((g) => g.length === max);
  const topTeams = max > 1 && largest.length === 1 ? [...largest[0]] : [];
  const awarded = {};
  for (const id of topTeams) {
    next[id] = (next[id] ?? 0) + pies;
    awarded[id] = pies;
  }

  const sproutFrom = sprout;
  let holder = sprout;
  let st = streak;
  let sproutEaten = false;
  const singles = groups.filter((g) => g.length === 1);
  if (singles.length === 1 && max >= 2) {
    holder = singles[0][0];
    st = 0;
  } else if (holder) {
    st = topTeams.includes(holder) ? st + 1 : 0;
    if (st >= 2) {
      holder = null;
      st = 0;
      sproutEaten = true;
    }
  }

  const winner = findWinner(next, holder, target);
  return {
    scores: next, sprout: holder, streak: st, topTeams, awarded,
    sproutFrom, sproutTo: holder, sproutEaten, winner,
  };
}

/** A single leader among non-holders at or above the target, else null. */
export function findWinner(scores, sprout, target) {
  const eligible = Object.entries(scores).filter(([id, p]) => id !== sprout && p >= target);
  if (!eligible.length) return null;
  const top = Math.max(...eligible.map(([, p]) => p));
  const leaders = eligible.filter(([, p]) => p === top);
  return leaders.length === 1 ? leaders[0][0] : null;
}

/**
 * Why no team won pies: 'none' (no answers), 'single' (only one answer),
 * 'different' (several answers, all different) or 'tie' (biggest groups tied).
 */
export function noTopReason(groups) {
  const sizes = groups.map((g) => g.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total === 0) return 'none';
  if (total === 1) return 'single';
  if (Math.max(...sizes) === 1) return 'different';
  return 'tie';
}

export const isSecondHelpings = (round) => round > 0 && round % 4 === 0;

const CAPTAIN_ACTIONS = new Set([
  'settings', 'start', 'advance', 'skip', 'close', 'merge', 'split', 'reset',
  'notSame', 'serve', 'next', 'playAgain', 'end',
]);

/**
 * @param {object} ctx hub context: teams(), isCaptain(id), changed(), now(), random(), finish()
 * @param {object|null} saved a snapshot() result to resume from
 * @param {{reload(): void, draw(random: () => number): string}} deck question source
 * @param {() => object} [language] gives matching.js its `lang`; asked again for each new game
 */
export function createGame(ctx, saved, deck, language = () => undefined) {
  let lang = language();
  let s = saved ? structuredClone(saved) : freshState();
  let timer = null;
  let groupSeq = s.groupSeq ?? 0;

  function freshState() {
    return {
      phase: 'lobby',
      settings: { target: 8, answerTime: 0, christmas: false },
      scores: {},
      sprout: null,
      streak: 0,
      round: 0,
      question: null,
      answers: {},
      players: [],
      deadline: null,
      groups: [],
      blanks: [],
      autoGroups: null,
      notSame: [],
      result: null,
      winner: null,
      history: [],
    };
  }

  const teamIds = () => ctx.teams().map((t) => t.id);
  const connectedIds = () => ctx.teams().filter((t) => t.connected).map((t) => t.id);

  function ensureScores() {
    for (const id of teamIds()) if (!(id in s.scores)) s.scores[id] = 0;
  }

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function armTimer() {
    clearTimer();
    if (s.phase !== 'question' || s.deadline == null) return;
    const ms = Math.max(0, s.deadline - ctx.now());
    timer = setTimeout(() => { timer = null; tick(); }, ms + 20);
    timer.unref?.();
  }

  /** Check the clock. Called by the timer; tests call it after moving now(). */
  function tick() {
    if (s.phase === 'question' && s.deadline != null && ctx.now() >= s.deadline) {
      closeAnswers();
      ctx.changed();
    } else {
      armTimer();
    }
  }

  function startQuestion() {
    s.round += 1;
    s.question = deck.draw(ctx.random, { christmas: !!s.settings.christmas });
    s.answers = {};
    ensureScores();
    s.players = teamIds();
    s.groups = [];
    s.blanks = [];
    s.autoGroups = null;
    s.notSame = [];
    s.result = null;
    s.phase = 'question';
    const secs = s.settings.answerTime;
    s.deadline = secs ? ctx.now() + secs * 1000 : null;
    armTimer();
  }

  function newGame() {
    deck.reload();
    lang = language();
    s.scores = {};
    s.sprout = null;
    s.streak = 0;
    s.round = 0;
    s.winner = null;
    s.history = [];
    startQuestion();
  }

  function newGroupId() {
    groupSeq += 1;
    s.groupSeq = groupSeq;
    return 'g' + groupSeq;
  }

  function closeAnswers() {
    clearTimer();
    s.deadline = null;
    const answers = s.players
      .filter((id) => teamIds().includes(id))
      .map((id) => ({ teamId: id, text: s.answers[id]?.text ?? '' }));
    const { groups, blanks } = groupAnswers(answers, lang);
    s.autoGroups = groups;
    s.groups = groups.map((members) => ({ id: newGroupId(), members }));
    s.blanks = blanks;
    s.phase = 'check';
  }

  function allLockedIn() {
    const live = connectedIds().filter((id) => s.players.includes(id));
    return live.length > 0 && live.every((id) => s.answers[id]?.locked);
  }

  function serve() {
    const pies = isSecondHelpings(s.round) ? 2 : 1;
    ensureScores();
    const groups = s.groups.map((g) => g.members.filter((id) => teamIds().includes(id)))
      .filter((g) => g.length);
    const r = scoreRound({
      groups, scores: s.scores, sprout: s.sprout, streak: s.streak, pies,
      target: s.settings.target,
    });
    const topGroup = s.groups.find((g) => r.topTeams.length && g.members.includes(r.topTeams[0]));
    s.result = {
      topAnswer: topGroup ? labelFor(topGroup.members) : null,
      noTop: r.topTeams.length ? null : noTopReason(groups),
      topTeams: r.topTeams,
      awarded: r.awarded,
      pies,
      sproutFrom: r.sproutFrom,
      sproutTo: r.sproutTo,
      sproutEaten: r.sproutEaten,
      streak: r.streak,
      winner: r.winner,
    };
    s.scores = r.scores;
    s.sprout = r.sprout;
    s.streak = r.streak;
    s.winner = r.winner;
    s.history.push({ round: s.round, question: s.question, topAnswer: s.result.topAnswer });
    s.phase = 'scores';
    ctx.scored?.();
  }

  function labelFor(members) {
    return groupLabel(members.map((id) => s.answers[id]?.text ?? ''));
  }

  const textOf = (id) => s.answers[id]?.text ?? '';

  /** Never ask "Same?" about these two sets of answers again this question. */
  function keepApart(some, others) {
    const pairs = some.flatMap((a) => others.map((b) => pairKey(textOf(a), textOf(b))));
    s.notSame = [...new Set([...(s.notSame ?? []), ...pairs])];
  }

  function toLobby(clear) {
    clearTimer();
    if (clear) {
      s.scores = {};
      s.sprout = null;
      s.streak = 0;
      s.round = 0;
      s.winner = null;
      s.history = [];
    }
    s.phase = 'lobby';
    s.question = null;
    s.answers = {};
    s.groups = [];
    s.blanks = [];
    s.result = null;
    s.deadline = null;
    ensureScores();
  }

  function advance() {
    switch (s.phase) {
      case 'lobby': return start();
      case 'question': closeAnswers(); return true;
      case 'check': serve(); return true;
      case 'scores': return next();
      case 'winner': toLobby(true); return true;
    }
    return false;
  }

  function start() {
    if (s.phase !== 'lobby') return { error: 'The game has already started.' };
    const n = ctx.teams().length;
    if (n < ctx.minTeams) return { error: `You need at least ${ctx.minTeams} teams to play.` };
    newGame();
    return true;
  }

  function next() {
    if (s.phase !== 'scores') return false;
    if (s.winner) { s.phase = 'winner'; return true; }
    startQuestion();
    return true;
  }

  function action(teamId, type, data = {}) {
    if (CAPTAIN_ACTIONS.has(type) && teamId !== 'tv' && !ctx.isCaptain(teamId)) {
      return { error: 'Only the captain can do that.' };
    }
    // The TV page may move the game on, stop it, and switch Christmas mode; nothing else.
    if (teamId === 'tv') {
      if (!['advance', 'end', 'settings'].includes(type)) return { error: 'Not allowed.' };
      if (type === 'settings') data = { christmas: data.christmas };
    }
    let r;
    switch (type) {
      case 'draft':
      case 'lock':
      case 'unlock': {
        if (s.phase !== 'question') return { error: 'Answers are closed.' };
        if (!s.players.includes(teamId)) return { error: "You'll join in from the next question." };
        const prev = s.answers[teamId] ?? { text: '', locked: false };
        const text = typeof data.text === 'string' ? cleanAnswer(data.text) : prev.text;
        const locked = type === 'lock' ? true : type === 'unlock' ? false : prev.locked;
        s.answers[teamId] = { text, locked };
        if (type === 'draft') return true; // drafts never broadcast
        if (allLockedIn()) closeAnswers();
        r = true;
        break;
      }
      case 'settings': {
        if (s.phase !== 'lobby') return { error: 'Settings can only change in the lobby.' };
        if (TARGETS.includes(data.target)) s.settings.target = data.target;
        if (ANSWER_TIMES.includes(data.answerTime)) s.settings.answerTime = data.answerTime;
        if (typeof data.christmas === 'boolean') s.settings.christmas = data.christmas;
        r = true;
        break;
      }
      case 'start': r = start(); break;
      case 'advance': r = advance(); break;
      case 'close':
        if (s.phase !== 'question') return { error: 'Not now.' };
        closeAnswers();
        r = true;
        break;
      case 'skip':
        if (s.phase !== 'question' && s.phase !== 'check') return { error: 'Not now.' };
        clearTimer();
        s.round -= 1; // a skipped question doesn't count
        startQuestion();
        r = true;
        break;
      case 'merge': {
        if (s.phase !== 'check') return { error: 'Not now.' };
        const from = s.groups.find((g) => g.id === data.from);
        const to = s.groups.find((g) => g.id === data.to);
        if (!from || !to || from === to) return { error: 'Those groups have changed.' };
        to.members.push(...from.members);
        s.groups = s.groups.filter((g) => g !== from);
        r = true;
        break;
      }
      case 'split': {
        if (s.phase !== 'check') return { error: 'Not now.' };
        const g = s.groups.find((x) => x.members.includes(data.teamId));
        if (!g || g.members.length < 2) return { error: 'That answer is already on its own.' };
        g.members = g.members.filter((id) => id !== data.teamId);
        keepApart([data.teamId], g.members); // don't ask about what the captain just undid
        s.groups.splice(s.groups.indexOf(g) + 1, 0, { id: newGroupId(), members: [data.teamId] });
        r = true;
        break;
      }
      case 'reset':
        if (s.phase !== 'check') return { error: 'Not now.' };
        s.groups = (s.autoGroups ?? []).map((members) => ({ id: newGroupId(), members: [...members] }));
        s.notSame = [];
        r = true;
        break;
      case 'notSame': { // the captain's "no" to a "Same?"
        if (s.phase !== 'check') return { error: 'Not now.' };
        const [a, b] = [data.a, data.b].map((id) => s.groups.find((g) => g.id === id));
        if (!a || !b || a === b) return { error: 'Those groups have changed.' };
        keepApart(a.members, b.members);
        r = true;
        break;
      }
      case 'serve':
        if (s.phase !== 'check') return { error: 'Not now.' };
        serve();
        r = true;
        break;
      case 'next': r = next(); break;
      case 'playAgain':
        if (s.phase !== 'winner') return { error: 'Not now.' };
        toLobby(true);
        r = true;
        break;
      case 'end':
        if (s.phase === 'lobby') return { error: 'No game to end.' };
        clearTimer();
        s.deadline = null;
        s.winner = leader();
        s.phase = 'winner';
        r = true;
        break;
      default:
        return { error: 'Unknown action.' };
    }
    if (r && r !== true) return r;
    if (!r) return { error: 'Not now.' };
    ctx.changed();
    return true;
  }

  function leader() {
    return findWinner(s.scores, s.sprout, 0);
  }

  function teamsChanged() {
    const ids = teamIds();
    ensureScores();
    for (const id of Object.keys(s.scores)) if (!ids.includes(id)) delete s.scores[id];
    if (s.sprout && !ids.includes(s.sprout)) { s.sprout = null; s.streak = 0; }
    s.players = s.players.filter((id) => ids.includes(id));
    if (s.phase === 'check') {
      s.groups = s.groups.map((g) => ({ ...g, members: g.members.filter((id) => ids.includes(id)) }))
        .filter((g) => g.members.length);
      s.blanks = s.blanks.filter((id) => ids.includes(id));
    }
    if (s.phase === 'question' && allLockedIn()) closeAnswers();
  }

  function viewFor(viewer) {
    const isTv = viewer === 'tv';
    const v = {
      phase: s.phase,
      settings: { ...s.settings },
      round: s.round,
      secondHelpings: isSecondHelpings(s.round),
      nextSecondHelpings: isSecondHelpings(s.round + 1),
      scores: { ...s.scores },
      sprout: s.sprout,
      streak: s.streak,
      target: s.settings.target,
      winner: s.winner,
    };
    if (s.phase === 'question') {
      v.question = s.question;
      v.remainingMs = s.deadline == null ? null : Math.max(0, s.deadline - ctx.now());
      v.players = [...s.players];
      v.lockedIn = s.players.filter((id) => s.answers[id]?.locked);
      if (!isTv) {
        v.playing = s.players.includes(viewer);
        const mine = s.answers[viewer];
        v.myAnswer = mine ? { text: mine.text, locked: mine.locked } : { text: '', locked: false };
      }
    }
    if (s.phase === 'check' || s.phase === 'scores') {
      v.question = s.question;
      v.groups = s.groups.map((g) => ({
        id: g.id,
        label: labelFor(g.members),
        members: g.members.map((id) => ({ teamId: id, text: s.answers[id]?.text ?? '' })),
      }));
      v.blanks = [...s.blanks];
      if (!isTv) v.myAnswer = s.answers[viewer]?.text ?? null;
    }
    if (s.phase === 'check' && !isTv && ctx.isCaptain(viewer)) {
      const groups = s.groups.map((g) => ({ id: g.id, texts: [...new Set(g.members.map(textOf))] }));
      v.maybeSame = suggestPairs(groups, lang, new Set(s.notSame));
    }
    if (s.phase === 'scores') v.result = structuredClone(s.result);
    return v;
  }

  function snapshot() {
    const snap = structuredClone(s);
    snap.groupSeq = groupSeq;
    return snap;
  }

  if (saved) armTimer();

  return {
    action,
    viewFor,
    teamsChanged,
    snapshot,
    destroy: clearTimer,
    tick,
    isLobby: () => s.phase === 'lobby',
    inGame: () => s.phase !== 'lobby',
    phase: () => s.phase,
  };
}

function cleanAnswer(text) {
  return [...text.replace(/[\u0000-\u001f\u007f]/g, '')].slice(0, MAX_ANSWER).join('');
}
