import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../hub/room.js';
import oso from '../games/odd-sprout-out/index.js';
import alphabet from '../games/alphabet-stuffing/index.js';
import { parseCategories } from '../games/alphabet-stuffing/checking.js';
import { fakeDeck, sink, flush, stubAi } from './helpers.js';

const CATS = parseCategories("Boy's name\nColour\nMusic artist or band [first or last word]");
const config = { categories: () => CATS, letters: () => ['M', 'B', 'S'] };

function setup({ teams = ['A', 'B', 'C'], minTeams = 1, ...roomOpts } = {}) {
  const clock = { t: 1_000_000 };
  const room = new Room({
    games: [oso, alphabet], game: alphabet, dataDir: null, deck: fakeDeck(),
    now: () => clock.t, random: () => 0.5, minTeams, config: { 'alphabet-stuffing': config }, ...roomOpts,
  });
  const toks = teams.map((n) => room.join(n).token);
  const sinks = toks.map((t) => { const s = sink(); room.connect(t, s); return s; });
  const ids = toks.map((t) => room.teamForToken(t).id);
  return { room, clock, toks, sinks, ids };
}

function playToReview(room, toks, answers) {
  assert.equal(room.action(toks[0], 'start'), true);
  assert.equal(room.action(toks[0], 'startClock'), true);
  const letter = room.game.viewFor('tv').letter;
  toks.forEach((t, i) => room.action(t, 'done', { answers: answers(letter)[i] }));
  assert.equal(room.game.viewFor('tv').phase, 'review');
  return letter;
}

test('going back and confirming never double-counts points', () => {
  const { room, toks, ids } = setup();
  playToReview(room, toks, (L) => [[L + 'ark', L + 'auve', ''], [L + 'ark', L + 'agenta', ''], [L + 'ax', '', '']]);
  // Forward, back, forward again, live points along the way.
  room.action(toks[0], 'reviewNext');
  room.action(toks[0], 'reviewBack');
  room.action(toks[0], 'reject', { teamId: ids[2] }); // category 0: Max rejected
  room.action(toks[0], 'restore', { teamId: ids[2] }); // ...then restored
  room.action(toks[0], 'reviewNext');
  room.action(toks[0], 'reviewNext');
  assert.ok(room.action(toks[0], 'reviewNext').error, 'no category after the last');
  assert.deepEqual(room.game.viewFor('tv').totals, { [ids[0]]: 0, [ids[1]]: 0, [ids[2]]: 0 }, 'nothing added before confirming');
  assert.equal(room.action(toks[0], 'confirm'), true);
  const expected = { [ids[0]]: 1 + 2, [ids[1]]: 1 + 2, [ids[2]]: 2 };
  assert.deepEqual(room.game.viewFor('tv').totals, expected);
  // Confirming again, or going back, can't add them twice.
  assert.ok(room.action(toks[0], 'confirm').error);
  assert.ok(room.action(toks[0], 'reviewBack').error);
  assert.equal(room.action('tv', 'advance'), true); // scores → next letter
  assert.deepEqual(room.game.viewFor('tv').totals, expected);
  room.destroy();
});

test('TV Next walks the categories and confirms once at the end', () => {
  const { room, toks, ids } = setup();
  playToReview(room, toks, (L) => [[L + 'ark', '', ''], [L + 'ike', '', ''], ['', '', '']]);
  for (let i = 0; i < 3; i++) assert.equal(room.action('tv', 'advance'), true);
  const v = room.game.viewFor('tv');
  assert.equal(v.phase, 'scores');
  assert.deepEqual(v.totals, { [ids[0]]: 2, [ids[1]]: 2, [ids[2]]: 0 });
  assert.ok(room.action('tv', 'reject', { teamId: ids[0] }).error, 'the TV cannot judge answers');
  room.destroy();
});

test('no payload contains another team\'s answers during answering', async () => {
  const { room, toks, sinks } = setup({ teams: ['A', 'B', 'C', 'D'] });
  const tv = sink();
  room.connect('tv', tv);
  room.action(toks[0], 'start');
  room.action(toks[0], 'startClock');
  const L = room.game.viewFor('tv').letter;
  const secrets = toks.map((_, i) => [L + 'zzsecret' + i, L + 'yysecret' + i, '']);
  room.action(toks[0], 'done', { answers: secrets[0] });
  room.action(toks[1], 'draft', { answers: secrets[1] });
  room.action(toks[2], 'done', { answers: secrets[2] });
  await flush();
  assert.equal(tv.last().game.phase, 'answering');
  const all = secrets.flat().filter(Boolean);
  const tvText = JSON.stringify(tv.states);
  for (const sec of all) assert.ok(!tvText.includes(sec), 'TV must not see ' + sec);
  sinks.forEach((sk, i) => {
    const text = JSON.stringify(sk.states) + JSON.stringify(room.viewFor(room.teamForToken(toks[i]).id));
    secrets.forEach((list, j) => {
      if (i !== j) for (const sec of list.filter(Boolean)) assert.ok(!text.includes(sec), `team ${i} must not see team ${j}'s answer`);
    });
  });
  assert.deepEqual(tv.last().game.done.length, 2, 'TV sees who is done');
  assert.deepEqual(sinks[0].last().game.myAnswers, secrets[0], 'a team sees its own answers');
  room.destroy();
});

test('a reconnecting phone gets its drafts back, and Done can be undone', async () => {
  const { room, toks } = setup();
  room.action(toks[0], 'start');
  room.action(toks[0], 'startClock');
  const L = room.game.viewFor('tv').letter;
  const closer = sink();
  const close = room.connect(toks[1], closer);
  room.action(toks[1], 'draft', { answers: [L + 'ark', L + 'aroon'] });
  close();
  const back = sink();
  room.connect(toks[1], back);
  assert.deepEqual(back.last().game.myAnswers, [L + 'ark', L + 'aroon', ''], 'every box restored');
  assert.equal(room.action(toks[1], 'done'), true);
  assert.equal(room.viewFor(room.teamForToken(toks[1]).id).game.myDone, true);
  assert.equal(room.action(toks[1], 'undone'), true);
  assert.equal(room.viewFor(room.teamForToken(toks[1]).id).game.myDone, false);
  assert.equal(room.game.viewFor('tv').phase, 'answering');
  room.destroy();
});

test('time running out ends answering and keeps drafts', () => {
  const { room, clock, toks } = setup();
  assert.equal(room.game.viewFor('tv').settings.minutes, 10, '10 minutes by default');
  assert.ok(room.action(toks[0], 'settings', { minutes: 2 }), 'old value ignored');
  assert.equal(room.game.viewFor('tv').settings.minutes, 10);
  room.action(toks[0], 'settings', { minutes: 3 });
  room.action(toks[0], 'start');
  room.action(toks[0], 'startClock');
  const L = room.game.viewFor('tv').letter;
  room.action(toks[0], 'draft', { answers: [L + 'ark'] });
  clock.t += 179_000;
  room.game.tick();
  assert.equal(room.game.viewFor('tv').phase, 'answering');
  clock.t += 1_000;
  room.game.tick();
  const v = room.game.viewFor('tv');
  assert.equal(v.phase, 'review');
  assert.equal(v.review.rows[0].text, L + 'ark');
  room.destroy();
});

test('letters: no repeats in a game; redraw only before the clock starts', () => {
  const { room, toks } = setup();
  room.action(toks[0], 'settings', { rounds: 3 });
  room.action(toks[0], 'start');
  const first = room.game.viewFor('tv').letter;
  assert.equal(room.action(toks[0], 'redraw'), true);
  const redrawn = room.game.viewFor('tv').letter;
  assert.notEqual(redrawn, first);
  assert.ok(room.action(toks[1], 'redraw').error, 'captain only');
  room.action(toks[0], 'startClock');
  assert.ok(room.action(toks[0], 'redraw').error, 'too late once the clock runs');
  const seen = [redrawn];
  for (let r = 2; r <= 3; r++) {
    room.action(toks[0], 'close');
    room.action(toks[0], 'confirm');
    room.action(toks[0], 'next');
    seen.push(room.game.viewFor('tv').letter);
    room.action(toks[0], 'startClock');
  }
  assert.equal(new Set(seen).size, 3, seen.join(''));
  room.destroy();
});

test('joint winners at the end', () => {
  const { room, toks, ids } = setup();
  room.action(toks[0], 'settings', { rounds: 1 });
  playToReview(room, toks, (L) => [[L + 'ark', '', ''], [L + 'ike', '', ''], ['', '', '']]);
  room.action(toks[0], 'confirm');
  room.action(toks[0], 'next');
  const v = room.game.viewFor('tv');
  assert.equal(v.phase, 'winner');
  assert.deepEqual(v.winners.sort(), [ids[0], ids[1]].sort());
  room.destroy();
});

test('game picker: captain or TV, lobby only; teams stay and scores start again', () => {
  const { room, toks, ids } = setup();
  assert.equal(room.viewFor('tv').games.length, 2);
  assert.ok(room.action(toks[1], 'pickGame', { gameId: 'odd-sprout-out' }).error, 'captain only');
  room.action(toks[0], 'settings', { rounds: 1 });
  playToReview(room, toks, (L) => [[L + 'ark', '', ''], ['', '', ''], ['', '', '']]);
  assert.ok(room.action(toks[0], 'pickGame', { gameId: 'odd-sprout-out' }).error, 'not mid-game');
  assert.ok(room.action('tv', 'pickGame', { gameId: 'odd-sprout-out' }).error, 'not mid-game from the TV either');
  room.action(toks[0], 'confirm');
  room.action(toks[0], 'next');
  room.action(toks[0], 'playAgain');
  assert.equal(room.action(toks[0], 'pickGame', { gameId: 'odd-sprout-out' }), true);
  const v = room.viewFor('tv');
  assert.equal(v.gameId, 'odd-sprout-out');
  assert.deepEqual(v.teams.map((t) => t.id), ids, 'same teams, same names');
  assert.equal(v.captainId, ids[0]);
  assert.ok(Object.values(v.game.scores).every((p) => p === 0), 'scores start again');
  assert.ok(room.action(toks[0], 'pickGame', { gameId: 'nope' }).error);
  assert.equal(room.action('tv', 'pickGame', { gameId: 'alphabet-stuffing' }), true, 'the TV can pick in the lobby');
  assert.ok(Object.values(room.viewFor('tv').game.totals).every((p) => p === 0));
  room.destroy();
});

test('AI teams switch brains with the game and play Alphabet Stuffing', async () => {
  const ai = stubAi(async (messages) => (messages[0].content.includes('word game')
    ? '```json\n{"Boy\'s name": "Max", "colour": "Mauve", "Music artist or band": "Madonna"}\n```' : 'Turkey'));
  const { room, toks } = setup({ teams: [], ai, aiPlayer: { thinkMs: [0, 0] }, game: oso });
  const human = room.join('Humans').token;
  room.connect(human, sink());
  assert.equal(room.action(human, 'addAiTeams'), true);
  assert.equal(room.action(human, 'pickGame', { gameId: 'alphabet-stuffing' }), true);
  room.action(human, 'start');
  room.action(human, 'startClock');
  await flush();
  await new Promise((r) => setTimeout(r, 30));
  const v = room.game.viewFor('tv');
  const L = v.letter;
  assert.equal(v.done.length, 2, 'both bots tapped Done');
  room.action(human, 'done', { answers: [] });
  const rows = room.game.viewFor('tv').review.rows;
  const botRows = rows.filter((r) => r.teamId !== room.teamForToken(human).id);
  for (const r of botRows) assert.equal(r.text, L === 'M' ? 'Max' : '', 'wrong-letter model answers are dropped');
  assert.equal(botRows.length, 2);
  void toks;
  room.destroy();
});
