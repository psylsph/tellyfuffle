// One More Present, with real presents: rules and phases. No I/O: time and randomness from ctx.
//
// lobby → draw → turn → result → draw … → opening → end
//
// The order of the slips in the hat never leaves this file, except in the saved snapshot.

export const SLIPS = [3, 4, 5];
export const STEAL_LIMITS = [1, 2, 3, 0]; // 0 = unlimited
export const SECONDS = [0, 20, 30, 60]; // 0 = unlimited
export const OPENINGS = ['end', 'taken'];
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 16;
export const MAX_PRESENTS = 120;
/** The draw: the hat shakes, then the slip unfolds with the name on it. */
export const SHAKE_MS = 2000;
export const NAME_MS = 1200;

const CAPTAIN_ACTIONS = new Set([
  'settings', 'addPlayer', 'removePlayer', 'start', 'advance', 'next', 'undo',
  'back', 'backToHat', 'end', 'playAgain',
]);

/** Crowns for players without phones, avoiding the ones teams have. */
const COLOURS = [
  '#6D4C41', '#78909C', '#7CB342', '#283593', '#D81B60', '#00897B',
  '#EF6C00', '#7B1FA2', '#1E88E5', '#E0A800', '#2E7D32', '#B3193F',
];
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const fold = (name) => name.toLocaleLowerCase();

function cleanName(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f\u200b\u2028\u2029\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A fair shuffle (Fisher-Yates). Runs of the same name are left alone: they're part of the fun. */
export function shuffle(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The opening order: round the players, one present each at a time, then the leftovers together.
 * @param {string[]} playerIds
 * @param {{number: number, holder: string|null}[]} presents still wrapped
 * @returns {({playerId: string, present: number} | {leftovers: number[]})[]}
 */
export function openingOrder(playerIds, presents) {
  const steps = [];
  const held = playerIds.map((id) => presents.filter((p) => p.holder === id).map((p) => p.number));
  for (let round = 0; held.some((h) => h.length > round); round++) {
    held.forEach((h, i) => { if (h.length > round) steps.push({ playerId: playerIds[i], present: h[round] }); });
  }
  const leftovers = presents.filter((p) => p.holder == null).map((p) => p.number);
  if (leftovers.length) steps.push({ leftovers });
  return steps;
}

export function createGame(ctx, saved) {
  let s = saved ? structuredClone(saved) : freshState();
  let timer = null;

  function freshState(keep = {}) {
    return {
      phase: 'lobby',
      settings: { slips: 5, stealLimit: 2, opening: 'end', showSlips: true, seconds: 0, presents: null, ...keep.settings },
      extras: keep.extras ?? [], // players without phones: { id, name }
      extraSeq: keep.extraSeq ?? 0,
      players: [], // fixed when the game starts: { id, name, phone }
      hat: [], // player ids; the next slip is the last one
      presents: [], // { number, holder, steals, opened }
      current: null, // whose slip is out
      revealed: false,
      drawn: 0,
      deadline: null,
      last: null, // what just happened, for the result screen
      history: [], // turns that can be undone
      thefts: {},
      steps: [], // the opening order
      step: 0,
    };
  }

  // ---- players ------------------------------------------------------------------------------

  const phones = () => ctx.teams().filter((t) => !t.bot);

  /** Everyone who would play if the game started now. A phone takes over a namesake without one. */
  function lobbyPlayers() {
    const teams = phones();
    const names = new Set(teams.map((t) => fold(t.name)));
    return [
      ...teams.map((t) => ({ id: t.id, name: t.name, phone: true })),
      ...s.extras.filter((x) => !names.has(fold(x.name))).map((x) => ({ ...x, phone: false })),
    ];
  }

  const isPlayer = (id) => s.players.some((p) => p.id === id);

  function playerViews() {
    const teams = new Map(ctx.teams().map((t) => [t.id, t]));
    const used = new Set([...teams.values()].map((t) => t.colour));
    const playing = s.phase !== 'lobby';
    return (playing ? s.players : lobbyPlayers()).map((p) => {
      const team = teams.get(p.id);
      const colour = team?.colour ?? COLOURS.find((c) => !used.has(c)) ?? COLOURS[used.size % COLOURS.length];
      used.add(colour);
      const v = { id: p.id, name: team?.name ?? p.name, colour, phone: p.phone, connected: p.phone ? !!team?.connected : true };
      if (playing && s.settings.showSlips) v.slips = s.hat.filter((id) => id === p.id).length;
      return v;
    });
  }

  // ---- presents -----------------------------------------------------------------------------

  const suggested = () => Math.min(MAX_PRESENTS, s.settings.slips * lobbyPlayers().length);
  const presentCount = () => s.settings.presents ?? suggested();
  const find = (number) => s.presents.find((p) => p.number === number);
  const pile = () => s.presents.filter((p) => p.holder == null);
  const taped = (p) => s.settings.stealLimit > 0 && p.steals >= s.settings.stealLimit;
  const stealable = (id) => s.presents.filter((p) => p.holder != null && p.holder !== id && !taped(p));

  // ---- timer --------------------------------------------------------------------------------

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function setDeadline(ms) {
    s.deadline = ms == null ? null : ctx.now() + ms;
    armTimer();
  }

  function armTimer() {
    clearTimer();
    if (s.deadline == null) return;
    timer = setTimeout(() => { timer = null; tick(); }, Math.max(0, s.deadline - ctx.now()) + 20);
    timer.unref?.();
  }

  /** Check the clock. Called by the timer; tests call it after moving now(). */
  function tick() {
    if (s.deadline == null) return;
    if (ctx.now() < s.deadline) { armTimer(); return; }
    if (s.phase === 'draw' && !s.revealed) { s.revealed = true; setDeadline(NAME_MS); } else if (s.phase === 'draw') beginTurn();
    else if (s.phase === 'turn') timeUp();
    ctx.changed();
  }

  // ---- flow ---------------------------------------------------------------------------------

  function start() {
    if (s.phase !== 'lobby') return { error: 'The game has already started.' };
    const players = lobbyPlayers();
    if (players.length < MIN_PLAYERS) return { error: `You need at least ${MIN_PLAYERS} players. The captain can add people without phones.` };
    if (players.length > MAX_PLAYERS) return { error: `${MAX_PLAYERS} players is the most.` };
    const count = presentCount();
    s.players = players;
    s.presents = Array.from({ length: count }, (_, i) => ({ number: i + 1, holder: null, steals: 0, opened: false }));
    s.hat = shuffle(players.flatMap((p) => Array(s.settings.slips).fill(p.id)), ctx.random);
    s.thefts = {};
    s.history = [];
    s.drawn = 0;
    draw();
    return true;
  }

  function draw() {
    s.current = s.hat.pop();
    s.drawn += 1;
    s.revealed = false;
    s.last = null;
    s.phase = 'draw';
    setDeadline(SHAKE_MS);
  }

  function beginTurn() {
    s.revealed = true;
    if (!pile().length && !stealable(s.current).length) {
      finishTurn({ type: 'skip', playerId: s.current });
      return;
    }
    s.phase = 'turn';
    setDeadline(s.settings.seconds ? s.settings.seconds * 1000 : null);
  }

  /** Record a finished turn, so it can be undone, and save the game. */
  function finishTurn(turn) {
    s.history.push(turn);
    s.last = turn;
    s.current = null;
    s.phase = 'result';
    setDeadline(null);
    ctx.scored?.();
  }

  function take(id, number, extra = {}) {
    const p = find(number);
    if (!p || p.holder != null) return { error: "That present isn't in the pile." };
    const turn = { type: 'take', playerId: id, present: p.number, wasOpened: p.opened, ...extra };
    p.holder = id;
    if (s.settings.opening === 'taken') p.opened = true;
    finishTurn(turn);
    return true;
  }

  function steal(id, number) {
    const p = find(number);
    if (!p || p.holder == null) return { error: 'Nobody has that present to steal.' };
    if (p.holder === id) return { error: "You can't steal your own present." };
    if (taped(p)) return { error: `Number ${p.number} is taped up: it can't be stolen again.` };
    const turn = { type: 'steal', playerId: id, present: p.number, from: p.holder };
    p.holder = id;
    p.steals += 1;
    s.thefts[id] = (s.thefts[id] ?? 0) + 1;
    finishTurn(turn);
    return true;
  }

  /** Out of time: a random present from the pile, or nothing if it's empty. */
  function timeUp() {
    const left = pile();
    if (!left.length) finishTurn({ type: 'skip', playerId: s.current, timeUp: true });
    else take(s.current, left[Math.floor(ctx.random() * left.length)].number, { timeUp: true });
  }

  /** A slip that's out but not played goes back on top of the hat. */
  function returnSlip() {
    if (s.current != null) { s.hat.push(s.current); s.drawn -= 1; }
    s.current = null;
    s.revealed = false;
    setDeadline(null);
  }

  /** Reverse the last turn, and put its slip back on top of the hat. */
  function undo() {
    if (!['draw', 'turn', 'result', 'opening'].includes(s.phase)) return { error: 'Not now.' };
    const turn = s.history.at(-1);
    if (!turn) return { error: 'Nothing to undo.' };
    returnSlip();
    s.history.pop();
    const p = turn.present ? find(turn.present) : null;
    if (turn.type === 'take') { p.holder = null; p.opened = turn.wasOpened; }
    if (turn.type === 'steal') { p.holder = turn.from; p.steals -= 1; s.thefts[turn.playerId] -= 1; }
    s.hat.push(turn.playerId);
    s.drawn -= 1;
    s.last = { type: 'undone', playerId: turn.playerId };
    s.steps = [];
    s.step = 0;
    s.phase = 'result';
    ctx.scored?.();
    return true;
  }

  function beginOpening() {
    returnSlip();
    s.steps = openingOrder(s.players.map((p) => p.id), s.presents.filter((p) => !p.opened || p.holder == null));
    s.step = 0;
    s.phase = s.steps.length ? 'opening' : 'end';
    ctx.scored?.();
  }

  function next() {
    if (s.phase === 'result') {
      if (s.hat.length) draw();
      else beginOpening();
      return true;
    }
    if (s.phase === 'opening') {
      s.step += 1;
      if (s.step >= s.steps.length) s.phase = 'end';
      ctx.scored?.();
      return true;
    }
    return { error: 'Not now.' };
  }

  function advance() {
    switch (s.phase) {
      case 'lobby': return start();
      case 'draw': beginTurn(); return true;
      case 'turn': return { error: 'Waiting for a present to be taken or stolen, on a phone.' };
      case 'end': return toLobby();
      default: return next();
    }
  }

  function toLobby() {
    clearTimer();
    s = freshState(s);
    return true;
  }

  /** A player has gone for good: their slips go, and their presents return to the pile. */
  function leave(id) {
    const gone = s.players.find((p) => p.id === id);
    if (!gone) return;
    s.players = s.players.filter((p) => p.id !== id);
    s.hat = s.hat.filter((x) => x !== id);
    for (const p of s.presents) if (p.holder === id) p.holder = null;
    delete s.thefts[id];
    s.history = []; // earlier turns may involve them, so they can't be undone any more
    if (s.phase === 'opening') {
      const done = s.steps.slice(0, s.step).filter((x) => x.playerId !== id);
      const opened = new Set(done.map((x) => x.present));
      s.steps = [...done, ...openingOrder(s.players.map((p) => p.id),
        s.presents.filter((p) => !opened.has(p.number) && (!p.opened || p.holder == null)))];
      s.step = done.length;
      if (s.step >= s.steps.length) s.phase = 'end';
    } else if (s.current === id || s.phase === 'result') {
      s.current = null;
      setDeadline(null);
      s.last = { type: 'left', name: gone.name };
      s.phase = 'result';
    }
    ctx.scored?.();
  }

  // ---- actions ------------------------------------------------------------------------------

  function settings(data) {
    if (s.phase !== 'lobby') return { error: 'Settings can only change in the lobby.' };
    const to = s.settings;
    if (SLIPS.includes(data.slips)) to.slips = data.slips;
    if (STEAL_LIMITS.includes(data.stealLimit)) to.stealLimit = data.stealLimit;
    if (OPENINGS.includes(data.opening)) to.opening = data.opening;
    if (SECONDS.includes(data.seconds)) to.seconds = data.seconds;
    if (typeof data.showSlips === 'boolean') to.showSlips = data.showSlips;
    if (data.presents === null) to.presents = null; // back to the suggested number
    else if (data.presents !== undefined) {
      if (!Number.isInteger(data.presents) || data.presents < 1 || data.presents > MAX_PRESENTS) {
        return { error: `Between 1 and ${MAX_PRESENTS} presents, please.` };
      }
      to.presents = data.presents;
    }
    return true;
  }

  function addPlayer(raw) {
    if (s.phase !== 'lobby') return { error: "Players can't join once the game has started." };
    const name = cleanName(raw);
    if (!name) return { error: 'Type a name.' };
    if ([...segmenter.segment(name)].length > 16) return { error: 'Keep it to 16 characters or fewer.' };
    const players = lobbyPlayers();
    if (players.some((p) => fold(p.name) === fold(name))) return { error: "That name's taken. Try another." };
    if (players.length >= MAX_PLAYERS) return { error: `${MAX_PLAYERS} players is the most.` };
    s.extras = s.extras.filter((x) => fold(x.name) !== fold(name));
    s.extraSeq += 1;
    s.extras.push({ id: 'x' + s.extraSeq, name });
    return true;
  }

  function removePlayer(id) {
    if (!s.extras.some((x) => x.id === id)) return { error: 'No such player.' };
    s.extras = s.extras.filter((x) => x.id !== id);
    leave(id);
    return true;
  }

  function action(teamId, type, data = {}) {
    if (teamId === 'tv') {
      if (!['advance', 'end'].includes(type)) return { error: 'Not allowed.' };
      // The TV cuts the drawing short with reduced motion: only the draw it was showing.
      if (data.draw !== undefined && (s.phase !== 'draw' || data.draw !== s.drawn)) return { error: 'Not now.' };
    } else if (CAPTAIN_ACTIONS.has(type) && !ctx.isCaptain(teamId)) {
      return { error: 'Only the captain can do that.' };
    }
    let r = true;
    switch (type) {
      case 'settings': r = settings(data); break;
      case 'addPlayer': r = addPlayer(data.name); break;
      case 'removePlayer': r = removePlayer(data.playerId); break;
      case 'start': r = start(); break;
      case 'advance': r = advance(); break;
      case 'next': r = next(); break;
      case 'take':
      case 'steal':
        if (s.phase !== 'turn') return { error: 'Not now.' };
        // The captain can choose for anyone: not everybody has a phone.
        if (teamId !== s.current && !ctx.isCaptain(teamId)) return { error: "It isn't your turn." };
        // The turn it was meant for, in case two phones choose at once.
        if (data.turn !== undefined && data.turn !== s.drawn) return { error: 'That turn is over.' };
        r = (type === 'take' ? take : steal)(s.current, data.present);
        break;
      case 'undo': r = undo(); break;
      case 'back':
        if (s.phase !== 'opening' || s.step === 0) return { error: 'Not now.' };
        s.step -= 1;
        ctx.scored?.();
        break;
      case 'backToHat':
        // The game was stopped early by mistake.
        if (s.phase !== 'opening' || !s.hat.length) return { error: 'Not now.' };
        s.phase = 'result';
        s.last = null;
        s.steps = [];
        s.step = 0;
        ctx.scored?.();
        break;
      case 'end':
        if (s.phase === 'lobby') return { error: 'No game to end.' };
        if (['draw', 'turn', 'result'].includes(s.phase)) beginOpening();
        else s.phase = 'end';
        break;
      case 'playAgain':
        if (s.phase !== 'end') return { error: 'Not now.' };
        toLobby();
        break;
      default:
        return { error: 'Unknown action.' };
    }
    if (r !== true) return r;
    ctx.changed();
    return true;
  }

  function teamsChanged() {
    if (s.phase === 'lobby') return;
    const ids = new Set(ctx.teams().map((t) => t.id));
    for (const p of [...s.players]) if (p.phone && !ids.has(p.id)) leave(p.id);
  }

  // ---- views --------------------------------------------------------------------------------

  function viewFor(viewer) {
    const v = { phase: s.phase, settings: { ...s.settings }, players: playerViews() };
    if (s.phase === 'lobby') {
      Object.assign(v, {
        suggested: suggested(), presentCount: presentCount(),
        minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS, maxPresents: MAX_PRESENTS,
      });
      return v;
    }
    const limit = s.settings.stealLimit;
    v.drawn = s.drawn;
    v.hatCount = s.hat.length; // how many slips are left, never whose is next
    v.presents = s.presents.map((p) => ({
      number: p.number, holder: p.holder, steals: p.steals, opened: p.opened, taped: taped(p),
      lastSteal: limit > 0 && p.holder != null && p.steals === limit - 1,
    }));
    v.canUndo = s.history.length > 0;
    if (viewer !== 'tv') v.playing = isPlayer(viewer);
    if (s.phase === 'draw') {
      v.revealed = s.revealed;
      if (s.revealed) v.current = s.current; // the name stays in the hat until the slip unfolds
    }
    if (s.phase === 'turn') {
      v.current = s.current;
      v.remainingMs = s.deadline == null ? null : Math.max(0, s.deadline - ctx.now());
    }
    if (s.phase === 'result') v.last = s.last ? { ...s.last } : null;
    if (s.phase === 'opening') {
      v.step = s.step;
      v.stepCount = s.steps.length;
      v.opening = structuredClone(s.steps[s.step]);
    }
    if (s.phase === 'end') {
      const most = Math.max(0, ...Object.values(s.thefts));
      v.thieves = most ? { count: most, ids: Object.keys(s.thefts).filter((id) => s.thefts[id] === most) } : null;
      const steals = Math.max(0, ...s.presents.map((p) => p.steals));
      v.mostWanted = steals ? { count: steals, numbers: s.presents.filter((p) => p.steals === steals).map((p) => p.number) } : null;
    }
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
