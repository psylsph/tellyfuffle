// Every game: no time limit by default; a round ends when every connected team has answered,
// or when the captain finishes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../hub/room.js';
import oso from '../games/odd-sprout-out/index.js';
import alphabet from '../games/alphabet-stuffing/index.js';
import naughty from '../games/naughty-list/index.js';
import { createAiPlayer, AI_PERSONAS } from '../hub/ai-player.js';
import { fakeDeck, sink, stubAi } from './helpers.js';

const GAMES = [
  { game: oso, setting: 'answerTime', open: 'question', closed: 'check', answer: ['lock', { text: 'Tea' }], begin: [] },
  { game: alphabet, setting: 'minutes', open: 'answering', closed: 'review', answer: ['done', { answers: [] }], begin: ['startClock'] },
  { game: naughty, setting: 'seconds', open: 'statement', closed: 'result', answer: ['answer', { choice: 'pass' }], begin: [] },
];

function setup({ game, begin, open }) {
  const clock = { t: 1_000_000 };
  const room = new Room({
    games: [oso, alphabet, naughty], game, dataDir: null, deck: fakeDeck(),
    now: () => clock.t, random: () => 0.5,
  });
  const toks = ['A', 'B', 'C', 'D'].map((n) => room.join(n).token);
  const drops = toks.map((t) => room.connect(t, sink()));
  const act = (i, type, data) => room.action(toks[i], type, data);
  const phase = () => room.game.viewFor('tv').phase;
  const play = () => {
    assert.equal(act(0, 'start'), true);
    for (const type of begin) assert.equal(act(0, type), true);
    assert.equal(phase(), open);
  };
  return { room, clock, act, phase, play, drops };
}

for (const g of GAMES) {
  test(`${g.game.name}: no time limit by default, and it ends once every connected team has answered`, () => {
    const s = setup(g);
    assert.equal(s.room.game.viewFor('tv').settings[g.setting], 0);
    s.play();
    assert.equal(s.room.game.viewFor('tv').remainingMs, null);
    s.clock.t += 24 * 3600_000;
    s.room.game.tick();
    assert.equal(s.phase(), g.open, 'waits as long as it takes');
    for (const i of [0, 1, 2]) s.act(i, ...g.answer);
    assert.equal(s.phase(), g.open, 'still waiting for the last team');
    s.drops[3]();
    assert.equal(s.phase(), g.closed, "a team that drops off doesn't hold it up");
    s.room.destroy();
  });

  test(`${g.game.name}: the captain, and only the captain, can finish the round early`, () => {
    const s = setup(g);
    s.play();
    s.act(1, ...g.answer);
    assert.equal(s.act(1, 'close').error, 'Only the captain can do that.');
    assert.equal(s.phase(), g.open);
    assert.equal(s.act(0, 'close'), true);
    assert.equal(s.phase(), g.closed);
    s.room.destroy();
  });
}

test("with no timer, a turn's own limit replaces the AI team's usual one", async () => {
  const ai = stubAi(() => new Promise(() => {}));
  const acts = [];
  const player = createAiPlayer({
    persona: AI_PERSONAS[0], seed: 1, ai, thinkMs: [0, 0], limitMs: 10, act: (type) => acts.push(type),
    kit: () => ({ turn: () => ({ key: 'k', remainingMs: null, limitMs: 120, messages: [], parse: String, submit: (act) => act('done') }) }),
  });
  player.onState({ game: {} });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(acts, []);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(acts, ['done']);
  player.stop();
});
