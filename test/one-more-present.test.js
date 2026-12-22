import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Room } from '../hub/room.js';
import oso from '../games/odd-sprout-out/index.js';
import present from '../games/one-more-present/index.js';
import { shuffle, openingOrder, SHAKE_MS, NAME_MS } from '../games/one-more-present/game.js';
import { fakeDeck, sink, flush } from './helpers.js';

/** A small seeded generator, so orders are repeatable. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setup({ teams = ['Ann', 'Bob', 'Cat'], extras = [], seed = 1, settings = {}, dataDir = null } = {}) {
  const clock = { t: 1_000_000 };
  const room = new Room({
    games: [oso, present], game: present, dataDir, deck: fakeDeck(), now: () => clock.t, random: seeded(seed),
  });
  const toks = teams.map((n) => room.join(n).token);
  const sinks = toks.map(() => sink());
  const drops = toks.map((t, i) => room.connect(t, sinks[i]));
  const tvSink = sink();
  room.connect('tv', tvSink);
  const act = (who, type, data) => room.action(who === 'tv' ? 'tv' : toks[who], type, data);
  for (const name of extras) assert.equal(act(0, 'addPlayer', { name }), true);
  assert.equal(act(0, 'settings', settings), true);
  const s = {
    room, clock, toks, sinks, drops, tvSink, act,
    tv: () => room.game.viewFor('tv'),
    state: () => room.game.snapshot(),
    id: (i) => room.teamForToken(toks[i]).id,
    /** Let the hat finish shaking and the name come out. */
    reveal() {
      clock.t += SHAKE_MS; room.game.tick();
      clock.t += NAME_MS; room.game.tick();
      return room.game.viewFor('tv').current;
    },
    /** Put this player's slip on top of the hat, for scripted turns. */
    pile: () => room.game.viewFor('tv').presents.filter((p) => p.holder == null),
    heldBy: (id) => room.game.viewFor('tv').presents.filter((p) => p.holder === id).map((p) => p.number),
  };
  return s;
}

const total = (s) => s.pile().length + s.tv().players.reduce((n, p) => n + s.heldBy(p.id).length, 0);

/** Draw until it's this player's turn, with everyone else taking from the pile. */
function turnOf(s, id) {
  for (let i = 0; i < 100; i++) {
    if (s.tv().phase === 'result') assert.equal(s.act(0, 'next'), true);
    const now = s.reveal();
    if (now === id) return;
    assert.equal(s.act(0, 'take', { present: s.pile()[0].number }), true);
  }
  assert.fail('never drawn');
}

// ---- the hat ---------------------------------------------------------------------------------

test('the hat holds slips × players, and each name is drawn exactly that many times', () => {
  for (const slips of [3, 4, 5]) {
    const s = setup({ extras: ['Gran'], settings: { slips } });
    assert.equal(s.act(0, 'start'), true);
    const counts = {};
    for (let i = 0; i < slips * 4; i++) {
      const id = s.reveal();
      counts[id] = (counts[id] ?? 0) + 1;
      assert.equal(s.act(0, 'take', { present: s.pile()[0].number }), true);
      assert.equal(s.tv().hatCount, slips * 4 - i - 1);
      s.act(0, 'next');
    }
    assert.deepEqual(Object.values(counts), [slips, slips, slips, slips]);
    assert.equal(s.tv().phase, 'opening');
    s.room.destroy();
  }
});

test('a fixed seed repeats the order, and over many seeds nobody is favoured', () => {
  const slips = ['a', 'b', 'c', 'd'].flatMap((x) => Array(5).fill(x));
  assert.deepEqual(shuffle(slips, seeded(7)), shuffle(slips, seeded(7)));
  assert.notDeepEqual(shuffle(slips, seeded(7)), shuffle(slips, seeded(8)));
  const first = { a: 0, b: 0, c: 0, d: 0 };
  const last = { a: 0, b: 0, c: 0, d: 0 };
  const n = 8000;
  const random = seeded(99);
  for (let i = 0; i < n; i++) {
    const order = shuffle(slips, random);
    first[order[0]] += 1;
    last[order.at(-1)] += 1;
  }
  for (const c of [...Object.values(first), ...Object.values(last)]) {
    assert.ok(Math.abs(c / n - 0.25) < 0.03, `about a quarter each: ${c / n}`);
  }
});

test('no client is told a name before the slip unfolds, or anything about the order', async () => {
  const s = setup({ extras: ['Gran'] });
  s.act(0, 'start');
  for (let i = 0; i < 12; i++) {
    await flush();
    for (const viewer of ['tv', s.id(0), s.id(1), s.id(2)]) {
      const g = s.room.game.viewFor(viewer);
      assert.equal(g.phase, 'draw');
      assert.equal(g.revealed, false);
      assert.ok(!('current' in g), 'the name is still in the hat');
      assert.ok(!('hat' in g) && !('history' in g));
    }
    s.reveal();
    s.act(0, 'take', { present: s.pile()[0].number });
    s.act(0, 'next');
  }
  await flush();
  for (const k of [s.tvSink, ...s.sinks]) {
    for (const st of k.states) assert.ok(!/"(hat|history|steps)":/.test(JSON.stringify(st.game)), 'never sent');
  }
  s.room.destroy();
});

test('slips left are sent only when the setting is on', () => {
  const s = setup({ settings: { showSlips: false } });
  s.act(0, 'start');
  assert.ok(s.tv().players.every((p) => !('slips' in p)));
  s.room.destroy();
  const s2 = setup();
  s2.act(0, 'start');
  assert.equal(s2.tv().players.reduce((n, p) => n + p.slips, 0), 14);
  s2.room.destroy();
});

// ---- taking and stealing ------------------------------------------------------------------------

test('a steal moves the present, counts it, and leaves the pile and the slips alone', () => {
  const s = setup();
  s.act(0, 'start');
  const [ann, bob] = [s.id(0), s.id(1)];
  turnOf(s, bob);
  assert.equal(s.act(1, 'take', { present: 9 }), true, 'on their own phone');
  turnOf(s, ann);
  const before = s.tv();
  assert.equal(s.act(0, 'steal', { present: 9 }), true);
  const after = s.tv();
  const p = after.presents.find((x) => x.number === 9);
  assert.equal(p.holder, ann);
  assert.equal(p.steals, 1);
  assert.equal(p.lastSteal, true, 'one steal left of two');
  assert.equal(after.presents.filter((x) => x.holder == null).length, before.presents.filter((x) => x.holder == null).length);
  assert.equal(after.players.find((x) => x.id === bob).slips, before.players.find((x) => x.id === bob).slips);
  assert.deepEqual(after.last, { type: 'steal', playerId: ann, present: 9, from: bob });
  assert.equal(total(s), 15);
  s.room.destroy();
});

test("can't steal your own, a taped one or one in the pile, take a held one, or act out of turn", () => {
  const s = setup({ settings: { stealLimit: 1 } });
  s.act(0, 'start');
  const [ann, bob] = [s.id(0), s.id(1)];
  assert.ok(s.act(0, 'take', { present: 1 }).error, 'not while the hat is shaking');
  turnOf(s, bob);
  assert.equal(s.act(2, 'take', { present: 9 }).error, "It isn't your turn.");
  assert.ok(s.act(1, 'steal', { present: 9 }).error, 'it is in the pile');
  for (const bad of [0, 16, '9', null, undefined, 1.5]) assert.ok(s.act(1, 'take', { present: bad }).error, String(bad));
  assert.equal(s.act(1, 'take', { present: 9 }), true);
  assert.ok(s.act(1, 'take', { present: 10 }).error, 'only one a turn');
  turnOf(s, ann);
  assert.ok(s.act(0, 'take', { present: 9 }).error, 'Bob has it');
  assert.equal(s.act(0, 'steal', { present: 9 }), true);
  assert.equal(s.tv().presents[8].taped, true);
  turnOf(s, bob);
  assert.match(s.act(1, 'steal', { present: 9 }).error, /taped up/);
  s.act(1, 'take', { present: s.pile()[0].number });
  turnOf(s, ann);
  assert.equal(s.act(0, 'steal', { present: 9 }).error, "You can't steal your own present.");
  s.room.destroy();
});

test('with unlimited steals nothing is ever taped up', () => {
  const s = setup({ teams: ['Ann', 'Bob'], settings: { stealLimit: 0, presents: 1 } });
  s.act(0, 'start');
  let steals = 0;
  let holder = null;
  while (s.tv().phase !== 'opening') {
    const id = s.reveal();
    if (s.tv().phase === 'turn') {
      const r = s.act(0, holder ? 'steal' : 'take', { present: 1 });
      assert.equal(r, true);
      if (holder) steals += 1;
      holder = id;
    } else assert.equal(id, undefined, 'skipped: they hold the only present');
    assert.equal(s.tv().presents[0].taped, false);
    assert.equal(s.tv().presents[0].steals, steals);
    s.act(0, 'next');
  }
  assert.ok(steals >= 1);
  s.room.destroy();
});

test('an empty pile with nothing to steal skips the slip, with a message', () => {
  const s = setup({ teams: ['Ann', 'Bob'], settings: { slips: 3, stealLimit: 1, presents: 1 } });
  s.act(0, 'start');
  s.reveal();
  s.act(0, 'take', { present: 1 });
  let skips = 0;
  while (s.tv().phase !== 'opening') {
    s.act(0, 'next');
    if (s.tv().phase === 'opening') break;
    s.reveal();
    if (s.tv().phase === 'turn') s.act(0, 'steal', { present: 1 });
    else { assert.equal(s.tv().last.type, 'skip'); skips += 1; }
  }
  assert.ok(skips >= 3, String(skips));
  s.room.destroy();
});

test('the captain can choose for anyone, and a choice meant for an earlier turn is refused', () => {
  const s = setup({ teams: ['Ann'], extras: ['Gran', 'Zed'] });
  s.act(0, 'start');
  const gran = s.tv().players.find((p) => p.name === 'Gran');
  assert.equal(gran.phone, false);
  turnOf(s, gran.id);
  assert.equal(s.act(0, 'take', { present: 15, turn: s.tv().drawn - 1 }).error, 'That turn is over.');
  assert.equal(s.act(0, 'take', { present: 15, turn: s.tv().drawn }), true);
  assert.ok(s.heldBy(gran.id).includes(15));
  s.room.destroy();
});

test('fewer presents than slips: once the pile is empty, every turn is a steal', () => {
  const s = setup({ extras: ['Gran'], settings: { presents: 8, stealLimit: 3 } });
  s.act(0, 'start');
  for (let i = 0; i < 20; i++) {
    const id = s.reveal();
    if (i < 8) assert.equal(s.act(0, 'take', { present: i + 1 }), true);
    else if (s.tv().phase === 'turn') {
      const loot = s.tv().presents.filter((p) => p.holder !== id && !p.taped).sort((a, b) => a.steals - b.steals);
      assert.ok(s.act(0, 'take', { present: 1 }).error);
      assert.equal(s.act(0, 'steal', { present: loot[0].number }), true);
    }
    assert.equal(total(s), 8);
    s.act(0, 'next');
  }
  assert.equal(s.tv().phase, 'opening');
  assert.equal(s.tv().stepCount, 8, 'every present is opened, and there are no leftovers');
  s.room.destroy();
});

// ---- time ------------------------------------------------------------------------------------------

test('no time limit by default; with one, a random present, or a skip if the pile is empty', () => {
  const s = setup();
  s.act(0, 'start');
  s.reveal();
  s.clock.t += 24 * 3600_000;
  s.room.game.tick();
  assert.equal(s.tv().phase, 'turn');
  s.room.destroy();

  const t = setup({ teams: ['Ann', 'Bob'], settings: { seconds: 20, presents: 1 } });
  t.act(0, 'start');
  t.reveal();
  assert.equal(t.tv().remainingMs, 20_000);
  t.clock.t += 20_000;
  t.room.game.tick();
  assert.equal(t.tv().last.type, 'take');
  assert.equal(t.tv().last.timeUp, true);
  const holder = t.tv().presents[0].holder;
  for (;;) {
    t.act(0, 'next');
    t.reveal();
    if (t.tv().phase === 'turn') break; // the other player: they could steal
  }
  t.clock.t += 20_000;
  t.room.game.tick();
  assert.equal(t.tv().last.type, 'skip');
  assert.equal(t.tv().presents[0].holder, holder);
  t.room.destroy();
});

// ---- undo ------------------------------------------------------------------------------------------

test('undo restores holders, steals, tape and slips, several times in a row, and back to the start', () => {
  const s = setup({ settings: { stealLimit: 1 } });
  s.act(0, 'start');
  const states = [];
  const shape = () => {
    const x = s.state();
    const hat = [...x.hat, ...(x.current ? [x.current] : [])];
    return JSON.stringify({ hat, presents: x.presents, thefts: Object.values(x.thefts).reduce((a, b) => a + b, 0) });
  };
  const random = seeded(5);
  while (s.tv().phase !== 'opening') {
    states.push(shape());
    const id = s.reveal();
    if (s.tv().phase === 'turn') {
      const loot = s.tv().presents.filter((p) => p.holder && p.holder !== id && !p.taped);
      if (loot.length && random() < 0.6) assert.equal(s.act(0, 'steal', { present: loot[0].number }), true);
      else assert.equal(s.act(0, 'take', { present: s.pile()[0].number }), true);
    }
    assert.equal(s.tv().presents.length, 15);
    s.act(0, 'next');
  }
  assert.ok(s.state().history.some((t) => t.type === 'steal'));
  assert.equal(states.length, 15);
  while (states.length) {
    assert.equal(s.act(0, 'undo'), true);
    assert.equal(shape(), states.pop());
    assert.equal(s.tv().last.type, 'undone');
  }
  assert.equal(s.act(0, 'undo').error, 'Nothing to undo.');
  assert.equal(s.tv().hatCount, 15);
  s.room.destroy();
});

test('undo during the next turn puts both slips back in order', () => {
  const s = setup();
  s.act(0, 'start');
  const first = s.reveal();
  s.act(0, 'take', { present: 3 });
  s.act(0, 'next');
  const second = s.reveal();
  assert.equal(s.act(1, 'undo').error, 'Only the captain can do that.');
  assert.equal(s.act(0, 'undo'), true);
  assert.equal(s.tv().hatCount, 15);
  s.act(0, 'next');
  assert.equal(s.reveal(), first);
  s.act(0, 'take', { present: 4 });
  s.act(0, 'next');
  assert.equal(s.reveal(), second);
  assert.equal(total(s), 15);
  s.room.destroy();
});

// ---- players -----------------------------------------------------------------------------------------

test('players without phones: names, limits, and a phone taking over its namesake', () => {
  const s = setup({ teams: ['Ann', 'Bob'] });
  assert.equal(s.act(1, 'addPlayer', { name: 'Gran' }).error, 'Only the captain can do that.');
  assert.ok(s.act(0, 'addPlayer', { name: '  ' }).error);
  assert.ok(s.act(0, 'addPlayer', { name: 'bob' }).error, 'taken');
  assert.ok(s.act(0, 'addPlayer', { name: 'x'.repeat(17) }).error);
  assert.equal(s.act(0, 'addPlayer', { name: '  Great   Gran ' }), true);
  assert.ok(s.act(0, 'addPlayer', { name: 'great gran' }).error);
  assert.equal(s.tv().players.at(-1).name, 'Great Gran');
  assert.equal(s.tv().suggested, 15);
  s.room.join('Great Gran');
  assert.equal(s.tv().players.length, 3, 'not counted twice');
  assert.equal(s.tv().players.at(-1).phone, true);
  for (let i = 0; i < 13; i++) assert.equal(s.act(0, 'addPlayer', { name: 'P' + i }), true);
  assert.ok(s.act(0, 'addPlayer', { name: 'One Too Many' }).error);
  const p0 = s.tv().players.find((p) => p.name === 'P0');
  assert.equal(new Set(s.tv().players.map((p) => p.id)).size, 16);
  assert.equal(s.act(0, 'removePlayer', { playerId: p0.id }), true);
  assert.equal(s.tv().players.length, 15);
  s.room.destroy();
});

test('needs two players, and the number of presents can be set or left to the suggestion', () => {
  const s = setup({ teams: ['Ann'] });
  assert.ok(s.act(0, 'start').error);
  s.act(0, 'addPlayer', { name: 'Gran' });
  assert.equal(s.tv().presentCount, 10);
  for (const presents of [0, 121, 2.5, '7']) assert.ok(s.act(0, 'settings', { presents }).error);
  assert.equal(s.act(0, 'settings', { presents: 7 }), true);
  assert.equal(s.tv().presentCount, 7);
  s.act(0, 'settings', { presents: null });
  assert.equal(s.tv().presentCount, 10);
  assert.equal(s.act(0, 'start'), true);
  assert.equal(s.tv().presents.length, 10);
  assert.ok(s.act(0, 'addPlayer', { name: 'Late' }).error);
  s.room.join('Later');
  assert.equal(s.tv().players.length, 2, 'nobody joins after the first draw');
  s.room.destroy();
});

test('a player who leaves loses their slips; their presents go back with their steal counts', () => {
  const s = setup({ extras: ['Gran'] });
  s.act(0, 'start');
  const [ann, bob] = [s.id(0), s.id(1)];
  turnOf(s, bob);
  s.act(0, 'take', { present: 20 });
  turnOf(s, ann);
  s.act(0, 'steal', { present: 20 });
  turnOf(s, bob);
  s.act(1, 'steal', { present: 20 });
  assert.equal(s.tv().presents[19].taped, true);
  assert.equal(s.act(0, 'removeTeam', { teamId: bob }), true);
  assert.equal(s.tv().presents[19].holder, null);
  assert.equal(s.tv().presents[19].steals, 2);
  assert.ok(!s.state().hat.includes(bob));
  assert.equal(total(s), 20);
  assert.equal(s.tv().last.type, 'left');
  // The one whose turn it is can go too, and so can someone without a phone.
  const gran = s.tv().players.find((p) => p.name === 'Gran').id;
  turnOf(s, gran);
  assert.equal(s.act(0, 'removePlayer', { playerId: gran }), true);
  assert.equal(s.tv().phase, 'result');
  assert.equal(total(s), 20);
  while (s.tv().phase !== 'opening') {
    s.act(0, 'next');
    if (s.tv().phase === 'draw') { s.reveal(); s.act(0, 'take', { present: s.pile()[0].number }); }
  }
  s.act(0, 'next');
  s.act(0, 'removeTeam', { teamId: s.id(2) });
  assert.ok(['opening', 'end'].includes(s.tv().phase));
  assert.equal(total(s), 20);
  s.room.destroy();
});

// ---- opening -----------------------------------------------------------------------------------------

test('the opening goes round the players one present at a time, then the leftovers', () => {
  const p = (number, holder) => ({ number, holder });
  assert.deepEqual(
    openingOrder(['a', 'b', 'c'], [p(1, 'b'), p(2, 'a'), p(3, null), p(4, 'a'), p(5, 'a'), p(6, 'b'), p(7, null)]),
    [
      { playerId: 'a', present: 2 }, { playerId: 'b', present: 1 },
      { playerId: 'a', present: 4 }, { playerId: 'b', present: 6 },
      { playerId: 'a', present: 5 }, { leftovers: [3, 7] },
    ],
  );
});

test('opened as soon as taken: only the leftovers wait for the end', () => {
  const s = setup({ teams: ['Ann', 'Bob'], settings: { slips: 3, presents: 7, opening: 'taken' } });
  s.act(0, 'start');
  for (let i = 0; i < 6; i++) { s.reveal(); s.act(0, 'take', { present: i + 1 }); s.act(0, 'next'); }
  assert.equal(s.tv().phase, 'opening');
  assert.deepEqual(s.tv().opening, { leftovers: [7] });
  s.act(0, 'next');
  assert.equal(s.tv().phase, 'end');
  s.room.destroy();
});

test('stopping early goes to the opening, and can be taken back', () => {
  const s = setup();
  s.act(0, 'start');
  s.reveal();
  s.act(0, 'take', { present: 1 });
  s.act(0, 'next');
  const before = s.state();
  assert.equal(s.act('tv', 'end'), true);
  assert.equal(s.tv().phase, 'opening');
  assert.equal(s.act(1, 'backToHat').error, 'Only the captain can do that.');
  assert.equal(s.act(0, 'backToHat'), true);
  assert.deepEqual(s.state().hat, [...before.hat, before.current], 'the slip that was out is back on top');
  s.act(0, 'end');
  s.act(0, 'end');
  assert.equal(s.tv().phase, 'end');
  s.room.destroy();
});

// ---- the TV, saving, and whole games ----------------------------------------------------------------------

test('the TV can move the game on and stop it, nothing else', () => {
  const s = setup();
  for (const type of ['take', 'steal', 'undo', 'settings', 'addPlayer', 'next', 'start']) {
    assert.ok(s.act('tv', type, { present: 1 }).error, type);
  }
  assert.equal(s.act('tv', 'advance'), true);
  assert.ok(s.act('tv', 'advance', { draw: 99 }).error, 'an old draw');
  assert.equal(s.act('tv', 'advance', { draw: s.tv().drawn }), true, 'reduced motion cuts the draw short');
  assert.equal(s.tv().phase, 'turn');
  assert.ok(s.act('tv', 'advance').error, 'somebody has to choose');
  s.room.destroy();
});

test('a restart resumes with the same hat, presents and phoneless players', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-'));
  try {
    const s = setup({ extras: ['Gran'], dataDir });
    s.act(0, 'start');
    for (let i = 0; i < 5; i++) { s.reveal(); s.act(0, 'take', { present: i + 1 }); if (i < 4) s.act(0, 'next'); }
    const before = s.state();
    s.act(0, 'next'); // a slip is out when the power goes
    s.room.destroy();
    const room = new Room({ games: [oso, present], dataDir, deck: fakeDeck(), now: () => s.clock.t + 60_000 });
    const tok = room.join('Ann').token;
    room.connect(tok, sink());
    assert.equal(room.action(tok, 'resume'), true);
    assert.equal(room.module.id, 'one-more-present');
    const after = room.game.snapshot();
    assert.deepEqual(after.hat, before.hat);
    assert.deepEqual(after.presents, before.presents);
    assert.ok(room.game.viewFor('tv').players.some((p) => p.name === 'Gran'));
    assert.equal(room.action(tok, 'undo'), true, 'and undo still works');
    room.destroy();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a whole game: six players, two without phones, one phone dropping off', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = setup({ teams: ['Ann', 'Bob', 'Cat', 'Dan'], extras: ['Gran', 'Tot'], seed });
    const random = seeded(seed * 31);
    s.act(0, 'start');
    let turns = 0;
    while (s.tv().phase !== 'opening') {
      const id = s.reveal();
      turns += 1;
      if (turns === 10) s.drops[1]();
      if (turns === 20) s.room.connect(s.toks[1], sink());
      if (s.tv().phase === 'turn') {
        const loot = s.tv().presents.filter((p) => p.holder && p.holder !== id && !p.taped);
        const i = s.toks.findIndex((t) => s.room.teamForToken(t).id === id);
        const connected = i >= 0 && s.tv().players.find((p) => p.id === id).connected;
        const who = connected ? i : 0; // the captain plays for anyone who can't
        const r = loot.length && random() < 0.4
          ? s.act(who, 'steal', { present: loot[Math.floor(random() * loot.length)].number })
          : s.act(who, 'take', { present: s.pile()[0].number });
        assert.equal(r, true);
      }
      assert.equal(total(s), 30);
      assert.equal(s.act(0, 'next'), true);
    }
    assert.equal(turns, 30);
    const opened = [];
    while (s.tv().phase === 'opening') {
      const o = s.tv().opening;
      opened.push(...(o.leftovers ?? [o.present]));
      if (o.present) assert.equal(s.tv().presents[o.present - 1].holder, o.playerId);
      s.act('tv', 'advance');
    }
    assert.deepEqual(opened.sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i + 1), 'each opened once');
    assert.equal(s.tv().phase, 'end');
    assert.equal(s.act(0, 'playAgain'), true);
    assert.equal(s.tv().phase, 'lobby');
    assert.equal(s.tv().players.length, 6, 'the same people, ready to go again');
    s.room.destroy();
  }
});
