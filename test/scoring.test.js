import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreRound, findWinner, isSecondHelpings } from '../games/odd-sprout-out/game.js';

const base = (groups, extra = {}) => scoreRound({
  groups, scores: {}, sprout: null, streak: 0, pies: 1, target: 8, ...extra,
});

test('4, 1: the 4 win, the 1 takes the Sprout', () => {
  const r = base([['a', 'b', 'c', 'd'], ['e']]);
  assert.deepEqual(r.topTeams, ['a', 'b', 'c', 'd']);
  assert.equal(r.scores.a, 1);
  assert.equal(r.scores.e, undefined);
  assert.equal(r.sprout, 'e');
});

test('3, 1, 1: the 3 win, Sprout unchanged', () => {
  const r = base([['a', 'b', 'c'], ['d'], ['e']], { sprout: 'x' });
  assert.deepEqual(r.topTeams, ['a', 'b', 'c']);
  assert.equal(r.sprout, 'x');
});

test('2, 2: nobody, Sprout unchanged', () => {
  const r = base([['a', 'b'], ['c', 'd']], { sprout: 'x' });
  assert.deepEqual(r.topTeams, []);
  assert.equal(r.sprout, 'x');
});

test('2, 2, 1: nobody wins, the 1 takes the Sprout', () => {
  const r = base([['a', 'b'], ['c', 'd'], ['e']], { sprout: 'a' });
  assert.deepEqual(r.topTeams, []);
  assert.equal(r.sprout, 'e');
  assert.equal(r.sproutFrom, 'a');
});

test('1, 1, 1: nobody, Sprout unchanged', () => {
  const r = base([['a'], ['b'], ['c']], { sprout: 'x' });
  assert.deepEqual(r.topTeams, []);
  assert.equal(r.sprout, 'x');
});

test('3, blank: the 3 win, Sprout unchanged (blanks are not in groups)', () => {
  const r = base([['a', 'b', 'c']], { sprout: 'x' });
  assert.deepEqual(r.topTeams, ['a', 'b', 'c']);
  assert.equal(r.sprout, 'x');
});

test('Second Helpings: every fourth question, worth 2', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8, 12].map(isSecondHelpings), [false, false, false, true, false, true, true]);
  const r = base([['a', 'b'], ['c']], { pies: 2, scores: { a: 3 } });
  assert.equal(r.scores.a, 5);
  assert.equal(r.scores.b, 2);
  assert.deepEqual(r.awarded, { a: 2, b: 2 });
});

test('Eat the Sprout: two top answers running clears it', () => {
  let r = base([['h', 'b', 'c'], ['d'], ['e']], { sprout: 'h' });
  assert.equal(r.sprout, 'h');
  assert.equal(r.streak, 1);
  r = scoreRound({ groups: [['h', 'b'], ['c'], ['d'], ['e']], scores: r.scores, sprout: 'h', streak: 1, pies: 1, target: 8 });
  assert.equal(r.sprout, null);
  assert.equal(r.sproutEaten, true);
  assert.equal(r.streak, 0);
});

test('streak resets when the holder misses the top answer', () => {
  const r = base([['a', 'b', 'c'], ['h', 'd']], { sprout: 'h', streak: 1 });
  assert.equal(r.streak, 0);
  assert.equal(r.sprout, 'h');
});

test('holder who is the lone answer keeps it with streak reset', () => {
  const r = base([['a', 'b', 'c'], ['h']], { sprout: 'h', streak: 1 });
  assert.equal(r.sprout, 'h');
  assert.equal(r.streak, 0);
});

test('a holder reaching the target cannot win', () => {
  const r = base([['h', 'b', 'c'], ['d'], ['e']], { sprout: 'h', scores: { h: 7, b: 3 } });
  assert.equal(r.scores.h, 8);
  assert.equal(r.winner, null);
});

test('holder at target is skipped; next eligible leader wins', () => {
  assert.equal(findWinner({ h: 9, a: 8, b: 2 }, 'h', 8), 'a');
});

test('tied leaders play on', () => {
  const r = base([['a', 'b', 'c'], ['d'], ['e']], { scores: { a: 7, b: 7, c: 2 } });
  assert.equal(r.winner, null);
});

test('a single leader at the target wins', () => {
  const r = base([['a', 'c', 'd'], ['b'], ['e']], { scores: { a: 7, b: 7 } });
  assert.equal(r.winner, 'a');
});

test('eating the Sprout and winning in the same round', () => {
  const r = base([['h', 'b', 'c'], ['d'], ['e']], { sprout: 'h', streak: 1, scores: { h: 7, b: 2 } });
  assert.equal(r.sproutEaten, true);
  assert.equal(r.sprout, null);
  assert.equal(r.winner, 'h');
});

test('no answers at all', () => {
  const r = base([], { sprout: 'x', streak: 1 });
  assert.deepEqual(r.topTeams, []);
  assert.equal(r.sprout, 'x');
  assert.equal(r.streak, 0);
});

test('reason for no top answer', async () => {
  const { noTopReason } = await import('../games/odd-sprout-out/game.js');
  assert.equal(noTopReason([]), 'none');
  assert.equal(noTopReason([['a']]), 'single');
  assert.equal(noTopReason([['a'], ['b'], ['c']]), 'different');
  assert.equal(noTopReason([['a', 'b'], ['c', 'd']]), 'tie');
});
