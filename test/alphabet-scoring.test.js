import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCategory, jointWinners } from '../games/alphabet-stuffing/game.js';

const CAT = { name: 'Boy\'s name', firstOrLast: false };
const entries = (...texts) => texts.map((text, i) => ({ teamId: 't' + (i + 1), text }));
const pts = (rows) => Object.fromEntries(rows.map((r) => [r.teamId, r.points]));
const review = (texts, overrides) => reviewCategory({ entries: entries(...texts), letter: 'M', category: CAT, overrides });

test('a valid, unique answer scores 2', () => {
  assert.deepEqual(pts(review(['Mark', 'Mike'])), { t1: 2, t2: 2 });
});

test('a 2-way duplicate scores 1 each', () => {
  assert.deepEqual(pts(review(['Mark', 'mark', 'Mike'])), { t1: 1, t2: 1, t3: 2 });
});

test('a 3-way duplicate scores 1 each', () => {
  assert.deepEqual(pts(review(['Mark', 'MARK', 'Mark!', 'Max'])), { t1: 1, t2: 1, t3: 1, t4: 2 });
});

test('two separate duplicate pairs', () => {
  assert.deepEqual(pts(review(['Mark', 'Max', 'mark', 'max', 'Mo'])), { t1: 1, t2: 1, t3: 1, t4: 1, t5: 2 });
});

test('blank scores 0 and is not a duplicate of anything', () => {
  const rows = review(['', 'Mark', '  ']);
  assert.deepEqual(pts(rows), { t1: 0, t2: 2, t3: 0 });
  assert.equal(rows[0].status, 'blank');
});

test('wrong letter is rejected automatically and scores 0', () => {
  const rows = review(['Nigel', 'Mark']);
  assert.equal(rows[0].status, 'rejected');
  assert.equal(rows[0].reason, 'wrong-letter');
  assert.deepEqual(pts(rows), { t1: 0, t2: 2 });
});

test('captain rejects: 0 points, and the other half of the pair becomes unique', () => {
  const rows = review(['Mark', 'Mark', 'Mike'], { status: { t1: 'rejected' } });
  assert.deepEqual(pts(rows), { t1: 0, t2: 2, t3: 2 });
  assert.equal(rows[0].reason, 'captain');
});

test('captain restores a wrong-letter answer', () => {
  const rows = review(['Nigel', 'Mark'], { status: { t1: 'accepted' } });
  assert.equal(rows[0].status, 'valid');
  assert.deepEqual(pts(rows), { t1: 2, t2: 2 });
});

test('captain merges a near match: Martin and Marvin are flagged, then merged by hand', () => {
  let rows = review(['Martin', 'Marvin', 'Mike']);
  assert.deepEqual(pts(rows), { t1: 2, t2: 2, t3: 2 }, 'not merged automatically');
  assert.deepEqual(rows[0].same, ['t2']);
  assert.deepEqual(rows[1].same, ['t1']);
  assert.deepEqual(rows[2].same, []);
  rows = review(['Martin', 'Marvin', 'Mike'], { group: { t2: rows[0].group } });
  assert.deepEqual(pts(rows), { t1: 1, t2: 1, t3: 2 });
  assert.deepEqual(rows[0].same, [], 'no longer flagged once merged');
});

test('captain splits an automatic duplicate', () => {
  const rows = review(['Mark', 'mark', 'MARK'], { group: { t3: 'solo:t3' } });
  assert.deepEqual(pts(rows), { t1: 1, t2: 1, t3: 2 });
});

test('a rejected answer in a merged group does not count towards the group size', () => {
  const rows = review(['Mark', 'Mark'], { status: { t2: 'rejected' } });
  assert.deepEqual(pts(rows), { t1: 2, t2: 0 });
});

test('first-or-last categories accept the last word', () => {
  const rows = reviewCategory({
    entries: entries('David Bowie', 'Blur'), letter: 'B',
    category: { name: 'Music artist or band', firstOrLast: true },
  });
  assert.deepEqual(pts(rows), { t1: 2, t2: 2 });
});

test('joint winners', () => {
  assert.deepEqual(jointWinners({ a: 10, b: 12, c: 12 }), ['b', 'c']);
  assert.deepEqual(jointWinners({ a: 10, b: 9 }), ['a']);
  assert.deepEqual(jointWinners({}), []);
});
