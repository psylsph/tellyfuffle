// The Naughty List: rules and phases. No I/O: statements come from an injected source, time and
// randomness from ctx.
//
// Privacy is the point of the game (AGENTS.md, "Privacy: hard requirements"):
// - Individual answers live only in `answers` below, never in the state `s` that views and
//   snapshots read, and only while a statement is open. Closing keeps the totals and deletes them.
// - Every viewer gets the same game view, with no team IDs in it. A phone also gets only
//   `responded` (true after Yes, No or Pass alike), `eligible` and, in Naughty, its own consent.
// - Nothing here logs, and snapshot() holds settings only.
//
// The Naughty version exists only when the source offers it (an adult content folder is set up;
// see statements.js). Without it there is no version setting and the views never mention one.

import { sentence } from './statements.js';

export const LENGTHS = [10, 20, 0]; // 0 = unlimited
export const SECONDS = [0, 20, 40]; // 0 = unlimited
export const MIN_SECRET = 4; // fewer answers than this and totals would give people away
const CHOICES = new Set(['yes', 'no', 'pass']);

const SQUEAL_GAP_MS = 2500; // one squeal at a time
const CAPTAIN_ACTIONS = new Set([
  'settings', 'start', 'begin', 'squeal', 'next', 'skip', 'close', 'hide', 'end', 'playAgain', 'backToLobby', 'advance',
]);

/** The words for the Naughty List meter. */
export function verdictLabel(share) {
  if (share < 0.2) return 'Angelic';
  if (share < 0.4) return 'Mostly Nice';
  if (share < 0.6) return 'On The Fence';
  if (share < 0.8) return 'Distinctly Cheeky';
  return 'Straight Onto The Naughty List';
}

/**
 * The end summary, built only from saved totals. Statements with too few answers are already
 * left out of `history`. Ties are broken at random; each award goes to a different statement
 * when there are enough of them.
 * @param {{text: string, yes: number, no: number}[]} history
 * @param {() => number} random
 */
export function summarise(history, random = Math.random) {
  const rows = history.map((r) => ({ ...r, share: r.yes / (r.yes + r.no) }));
  if (!rows.length) return { counted: 0 };
  const taken = new Set();
  const pick = (score) => {
    const pool = rows.filter((r) => !taken.has(r)).length ? rows.filter((r) => !taken.has(r)) : rows;
    const best = Math.max(...pool.map(score));
    const tied = pool.filter((r) => Math.abs(score(r) - best) < 1e-12);
    const r = tied[Math.floor(random() * tied.length)];
    taken.add(r);
    return { statement: sentence(r.text), yes: r.yes, no: r.no, share: r.share };
  };
  const guiltiest = pick((r) => r.share);
  const purest = pick((r) => -r.share);
  const divider = pick((r) => -Math.abs(r.share - 0.5));
  const yes = rows.reduce((a, r) => a + r.yes, 0);
  const all = rows.reduce((a, r) => a + r.yes + r.no, 0);
  const share = yes / all;
  return { counted: rows.length, guiltiest, purest, divider, verdict: { share, label: verdictLabel(share) } };
}

/**
 * @param {object} ctx hub context
 * @param {object|null} saved settings from snapshot(), if any
 * @param {{versions(): string[], load(version: string): {draw(random: () => number, exclude: Set<string>): string|null}}} source
 */
export function createGame(ctx, saved, source) {
  const s = {
    phase: 'lobby', // lobby → notice (Noisy Yes, Nice) or consent (Naughty) → statement → result → … → end
    settings: {
      version: 'nice', // never remembered between games
      noisy: false, // Noisy Yes: never remembered either
      length: LENGTHS.includes(saved?.settings?.length) ? saved.settings.length : 20,
      seconds: SECONDS.includes(saved?.settings?.seconds) ? saved.settings.seconds : 0,
    },
    version: 'nice', // the version being played
    noisy: false, // is Noisy Yes on for this game? Fixed when it starts
    noticed: new Set(), // teams that have seen the Noisy Yes notice (Nice; in Naughty, opting in does it)
    consent: {}, // teamId → 'in' | 'out' (Naughty only; per game)
    hidden: false,
    number: 0, // statements shown (skips don't count)
    statement: null, // the current ending
    shown: new Set(), // endings used this game
    deadline: null,
    result: null, // { totals: {yes, no} } or { tooFew: true }
    history: [], // { text, yes, no } for statements with enough answers
    summary: null,
  };
  /** teamId → 'yes' | 'no' | 'pass'. Memory only, and only while a statement is open. */
  let answers = new Map();
  /**
   * Noisy Yes only: who said yes to the statement whose result is showing, so their phones can
   * squeal. Memory only, never in snapshots or logs, and gone by the next statement.
   */
  let yesTeams = new Set();
  let squeals = 0; // presses for this statement
  let lastSqueal = -Infinity;
  let deck = null;
  let timer = null;
  /** Is the Naughty version on offer? Checked again whenever the game returns to the lobby. */
  let adult = false;
  const checkAdult = () => { adult = !!source.versions?.().includes('naughty'); };
  checkAdult();

  // ---- who plays --------------------------------------------------------------------------

  const humans = () => ctx.teams().filter((t) => !t.bot);
  const naughty = () => s.version === 'naughty' && s.phase !== 'lobby';
  /** With Noisy Yes on, nobody sees a statement until they've been told about it. */
  const needsNotice = (id) => s.noisy && !naughty() && s.phase !== 'end' && !s.noticed.has(id);
  /** May this team see statements and answer? AI teams never; in Naughty, only after opting in. */
  function eligible(id) {
    const t = ctx.teams().find((x) => x.id === id);
    if (!t || t.bot) return false;
    if (naughty()) return s.consent[id] === 'in';
    return !needsNotice(id);
  }
  const eligibleIds = () => humans().filter((t) => eligible(t.id));

  /** "5 of 7 answered": connected players, plus anyone whose answer is in before dropping off. */
  function counts() {
    const list = eligibleIds();
    const answered = list.filter((t) => answers.has(t.id)).length;
    const of = list.filter((t) => t.connected || answers.has(t.id)).length;
    return { answered, of };
  }

  function everyoneIn() {
    const live = eligibleIds().filter((t) => t.connected);
    return live.length > 0 && live.every((t) => answers.has(t.id));
  }

  // ---- timer ------------------------------------------------------------------------------

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function armTimer() {
    clearTimer();
    if (s.phase !== 'statement' || s.deadline == null) return;
    timer = setTimeout(() => { timer = null; tick(); }, Math.max(0, s.deadline - ctx.now()) + 20);
    timer.unref?.();
  }

  function tick() {
    if (s.phase === 'statement' && s.deadline != null && ctx.now() >= s.deadline) {
      close();
      ctx.changed();
    }
  }

  // ---- flow -------------------------------------------------------------------------------

  function forgetAnswers() {
    answers.clear();
    answers = new Map();
    yesTeams = new Set();
    squeals = 0;
    lastSqueal = -Infinity;
  }

  function nextStatement() {
    clearTimer();
    forgetAnswers();
    const length = s.settings.length;
    const text = length && s.number >= length ? null : deck.draw(() => ctx.random(), s.shown);
    if (!text) return finish();
    s.shown.add(text);
    s.statement = text;
    s.number += 1;
    s.result = null;
    s.phase = 'statement';
    s.deadline = s.settings.seconds ? ctx.now() + s.settings.seconds * 1000 : null;
    armTimer();
    return true;
  }

  /** Close the statement: keep the totals, delete the answers (Noisy Yes keeps who said yes). */
  function close() {
    if (s.phase !== 'statement') return;
    clearTimer();
    s.deadline = null;
    let yes = 0;
    let no = 0;
    const saidYes = new Set();
    for (const t of eligibleIds()) {
      const a = answers.get(t.id);
      if (a === 'yes') { yes++; saidYes.add(t.id); }
      else if (a === 'no') no++;
    }
    forgetAnswers();
    if (yes + no < MIN_SECRET) {
      s.result = { tooFew: true };
    } else {
      s.result = { totals: { yes, no } };
      s.history.push({ text: s.statement, yes, no });
      if (s.noisy) yesTeams = saidYes;
    }
    s.phase = 'result';
  }

  /** Make the phone of everyone who said yes give them away. */
  function squeal() {
    if (!s.noisy) return { error: 'Noisy Yes is off.' };
    if (s.phase !== 'result') return { error: 'Not now.' };
    if (s.result?.tooFew) return { error: 'Too few answers to give anyone away.' };
    if (!yesTeams.size) return { error: 'Nobody to give away.' };
    if (ctx.now() - lastSqueal < SQUEAL_GAP_MS) return { error: 'Give them a moment.' };
    lastSqueal = ctx.now();
    squeals += 1;
    return true;
  }

  function skip() {
    if (s.phase !== 'statement') return { error: 'Not now.' };
    s.number -= 1; // a skipped statement doesn't count, and leaves no trace
    return nextStatement();
  }

  function finish() {
    clearTimer();
    forgetAnswers();
    s.deadline = null;
    s.statement = null;
    s.result = null;
    s.summary = summarise(s.history, () => ctx.random());
    s.phase = 'end';
    return true;
  }

  function newGame(forced = false) {
    // Only the chosen file. A forced game (checking statements) doesn't mark any as used.
    deck = source.load(s.version, { remember: !forced });
    s.number = 0;
    s.shown = new Set();
    s.history = [];
    s.summary = null;
    s.hidden = false;
  }

  function toLobby() {
    clearTimer();
    forgetAnswers();
    deck = null;
    Object.assign(s, {
      phase: 'lobby', version: 'nice', noisy: false, noticed: new Set(), consent: {}, hidden: false, number: 0, statement: null,
      shown: new Set(), deadline: null, result: null, history: [], summary: null,
    });
    s.settings.version = 'nice'; // Nice is always the default for a new game
    s.settings.noisy = false; // and Noisy Yes always starts off
    checkAdult();
  }

  function start(data) {
    if (s.phase !== 'lobby') return { error: 'The game has already started.' };
    const players = humans().filter((t) => t.connected).length;
    // Force play: the captain starts with fewer players, e.g. alone to read through the statements.
    const force = data.force === true;
    if (players < (force ? 1 : ctx.minTeams)) return { error: `You need at least ${ctx.minTeams} players, one per phone.` };
    if (!adult) s.settings.version = 'nice';
    s.version = s.settings.version;
    const noisy = s.settings.noisy;
    if (s.version === 'naughty') {
      if (data.adults !== true) return { error: 'First confirm that everyone playing is 18 or over.' };
      newGame(force);
      s.noisy = noisy;
      s.consent = {};
      s.phase = 'consent';
      return true;
    }
    newGame(force);
    s.noisy = noisy;
    if (noisy) {
      s.noticed = new Set();
      s.phase = 'notice'; // everyone is told before the first statement
      return true;
    }
    return nextStatement();
  }

  function begin(data = {}) {
    if (s.phase === 'notice') {
      const here = humans().filter((t) => t.connected);
      if (!here.length) return { error: 'Not now.' };
      for (const t of here) s.noticed.add(t.id); // it was on their screen
      return nextStatement();
    }
    if (s.phase !== 'consent') return { error: 'Not now.' };
    const inCount = eligibleIds().filter((t) => t.connected).length;
    if (inCount < (data.force === true ? 1 : ctx.minTeams)) {
      return { error: `Wait for at least ${ctx.minTeams} players to choose "I'm 18+, Count Me In".` };
    }
    return nextStatement();
  }

  function next() {
    if (s.phase !== 'result') return { error: 'Not now.' };
    return nextStatement();
  }

  // ---- actions ------------------------------------------------------------------------------

  function action(teamId, type, data = {}) {
    const tv = teamId === 'tv';
    if (tv) {
      // The TV may move on and stop the game; it can never start Naughty or change anything else.
      if (type === 'end') return done(s.phase === 'lobby' ? { error: 'No game to end.' } : finish());
      if (type !== 'advance') return { error: 'Not allowed.' };
      if (s.phase === 'notice') return done(begin());
      if (s.phase === 'statement') { close(); return done(true); }
      if (s.phase === 'result') return done(next());
      return { error: 'Not now.' };
    }
    if (CAPTAIN_ACTIONS.has(type) && !ctx.isCaptain(teamId)) return { error: 'Only the captain can do that.' };
    switch (type) {
      case 'answer': {
        if (s.phase !== 'statement') return { error: 'This statement has closed.' };
        if (!eligible(teamId)) return { error: "You're not playing this one." };
        if (!CHOICES.has(data.choice)) return { error: 'Bad request.' };
        const before = counts().answered;
        answers.set(teamId, data.choice);
        if (everyoneIn()) { close(); return done(true); }
        // A changed answer leaves the count alone: nothing is sent, so nobody can tell.
        return counts().answered !== before ? done(true) : true;
      }
      case 'gotIt': {
        // A late joiner has read the Noisy Yes notice.
        if (!needsNotice(teamId) || s.phase === 'notice' || s.phase === 'lobby') return { error: 'Not now.' };
        const t = ctx.teams().find((x) => x.id === teamId);
        if (!t || t.bot) return { error: 'Not allowed.' };
        s.noticed.add(teamId);
        return done(true);
      }
      case 'optIn':
      case 'sitOut': {
        if (!naughty()) return { error: 'Not now.' };
        const t = ctx.teams().find((x) => x.id === teamId);
        if (!t || t.bot) return { error: 'Not allowed.' };
        s.consent[teamId] = type === 'optIn' ? 'in' : 'out';
        if (type === 'sitOut') { answers.delete(teamId); yesTeams.delete(teamId); }
        if (s.phase === 'statement' && everyoneIn()) close();
        return done(true);
      }
      case 'settings': {
        if (s.phase !== 'lobby') return { error: 'Settings can only change in the lobby.' };
        if (data.version !== undefined) {
          checkAdult();
          if (data.version === 'nice' || (adult && data.version === 'naughty')) s.settings.version = data.version;
          else return { error: 'Not available.' };
        }
        if (LENGTHS.includes(data.length)) s.settings.length = data.length;
        if (typeof data.noisy === 'boolean') s.settings.noisy = data.noisy;
        if (SECONDS.includes(data.seconds)) s.settings.seconds = data.seconds;
        return done(true);
      }
      case 'start': return done(start(data));
      case 'begin': return done(begin(data));
      case 'squeal': return done(squeal());
      case 'next': return done(next());
      case 'advance':
        if (s.phase === 'notice') return done(begin());
        if (s.phase === 'statement') { close(); return done(true); }
        return done(next());
      case 'close':
        if (s.phase !== 'statement') return { error: 'Not now.' };
        close();
        return done(true);
      case 'skip': return done(skip());
      case 'hide':
        if (!naughty()) return { error: 'Not now.' };
        s.hidden = !s.hidden;
        return done(true);
      case 'end':
        if (s.phase === 'lobby') return { error: 'No game to end.' };
        return done(finish());
      case 'playAgain': {
        if (s.phase !== 'end') return { error: 'Not now.' };
        const was = s.version;
        toLobby();
        // Nice can go straight round again; Naughty needs choosing and confirming afresh.
        if (was === 'nice') start({}); // if too few players are left, it simply waits in the lobby
        return done(true);
      }
      case 'backToLobby':
        if (s.phase !== 'end') return { error: 'Not now.' };
        toLobby();
        return done(true);
      default:
        return { error: 'Unknown action.' };
    }
  }

  function done(r) {
    if (r === true) { ctx.changed(); return true; }
    return r ?? { error: 'Not now.' };
  }

  function teamsChanged() {
    const ids = new Set(ctx.teams().map((t) => t.id));
    for (const id of [...answers.keys()]) if (!ids.has(id)) answers.delete(id);
    for (const id of [...yesTeams]) if (!ids.has(id)) yesTeams.delete(id);
    for (const id of [...s.noticed]) if (!ids.has(id)) s.noticed.delete(id);
    for (const id of Object.keys(s.consent)) if (!ids.has(id)) delete s.consent[id];
    if (s.phase === 'statement' && everyoneIn()) close();
  }

  // ---- views ---------------------------------------------------------------------------------

  /**
   * The same for every viewer, except a phone's own `responded`, `eligible`, `needsNotice` and
   * consent, and `squeal`: sent only to phones that said yes, once the captain has pressed it.
   * Viewers who may not see statements (TV while hidden, phones not opted in) get none.
   */
  function viewFor(viewer) {
    const isTv = viewer === 'tv';
    const v = {
      phase: s.phase,
      settings: { length: s.settings.length, seconds: s.settings.seconds, noisy: s.settings.noisy },
      minSecret: MIN_SECRET,
    };
    if (s.phase === 'lobby' ? s.settings.noisy : s.noisy) v.noisy = true;
    // Version fields only when there is another version: otherwise nothing mentions one.
    if (adult || naughty()) {
      v.adult = true;
      v.settings.version = s.settings.version;
      v.version = s.phase === 'lobby' ? s.settings.version : s.version;
      v.adultsOnly = v.version === 'naughty';
      v.hidden = naughty() && s.hidden;
    }
    const mayShow = isTv ? !v.hidden : eligible(viewer);
    if (s.phase === 'consent') {
      v.optedIn = eligibleIds().filter((t) => t.connected).length;
    }
    if (s.phase === 'statement' || s.phase === 'result') {
      v.number = s.number;
      v.length = s.settings.length;
    }
    if (s.phase === 'statement') {
      Object.assign(v, counts());
      v.remainingMs = s.deadline == null ? null : Math.max(0, s.deadline - ctx.now());
      if (mayShow) v.statement = sentence(s.statement);
    }
    if (s.phase === 'result') {
      v.tooFew = !!s.result?.tooFew;
      if (mayShow) {
        v.statement = sentence(s.statement);
        if (s.result?.totals) v.totals = { ...s.result.totals };
      }
    }
    if (s.phase === 'end' && mayShow) v.summary = structuredClone(s.summary);
    if (!isTv) {
      v.eligible = eligible(viewer);
      if (naughty()) v.consent = s.consent[viewer] ?? null;
      if (s.phase === 'statement') v.responded = answers.has(viewer);
      if (s.phase !== 'lobby' && needsNotice(viewer)) v.needsNotice = true;
      if (s.phase === 'result' && squeals && yesTeams.has(viewer)) v.squeal = squeals;
    }
    return v;
  }

  /** Settings only: never answers, totals or statements. */
  function snapshot() {
    return { settings: { length: s.settings.length, seconds: s.settings.seconds } };
  }

  return {
    action,
    viewFor,
    teamsChanged,
    snapshot,
    tick,
    destroy() { clearTimer(); forgetAnswers(); },
    isLobby: () => s.phase === 'lobby',
    inGame: () => s.phase !== 'lobby',
    phase: () => s.phase,
    /** How many individual answers are held in memory (tests check this is 0 after closing). */
    heldAnswers: () => answers.size,
    /** How many Yes players are held for Noisy Yes (0 unless it's on and a result is showing). */
    heldYes: () => yesTeams.size,
  };
}
