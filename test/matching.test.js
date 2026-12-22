import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, sameAnswer, groupAnswers, groupLabel } from '../games/odd-sprout-out/matching.js';

const SHOULD_MATCH = [
  ['Mince pies', 'mince pie'],
  ['The Beatles', 'beatles'],
  ['ice-cream', 'icecream'],
  ['seven', '7'],
  ['brocoli', 'broccoli'],
];
const SHOULD_NOT = [
  ['horse', 'house'],
  ['goose', 'moose'],
  ['1990', '1991'],
  ['cat', 'hat'],
];

for (const [a, b] of SHOULD_MATCH) {
  test(`matches: ${a} / ${b}`, () => assert.ok(sameAnswer(a, b)));
}
for (const [a, b] of SHOULD_NOT) {
  test(`does not match: ${a} / ${b}`, () => assert.ok(!sameAnswer(a, b)));
}

test('normalise details', () => {
  assert.equal(normalise('Crème Brûlée'), 'cremebrulee');
  assert.equal(normalise('Fish & Chips'), 'fishandchip');
  assert.equal(normalise('  A   Partridge!! '), 'partridge');
  assert.equal(normalise('My keys'), 'key');
  assert.equal(normalise('twenty'), '20');
  assert.equal(normalise('Berries'), 'berry');
  assert.equal(normalise('boxes'), 'box');
  assert.equal(normalise('glass'), 'glass');
  assert.equal(normalise('geese'), 'goose');
  assert.equal(normalise('the'), 'the');
  assert.equal(normalise('ＭＩＮＣＥ'), 'mince');
});

test('typo rules: swap, short words, first letter', () => {
  assert.ok(sameAnswer('crakcers', 'crackers'));
  assert.ok(!sameAnswer('pudding', 'budding'), 'different first letter');
  assert.ok(!sameAnswer('stuffing', 'stuffed'), 'two edits');
});

test('groupAnswers groups and sets blanks aside', () => {
  const { groups, blanks } = groupAnswers([
    { teamId: 'a', text: 'Mince pies' },
    { teamId: 'b', text: 'mince pie' },
    { teamId: 'c', text: 'Turkey' },
    { teamId: 'd', text: '   ' },
    { teamId: 'e', text: 'turkeys' },
    { teamId: 'f', text: 'sprouts' },
  ]);
  assert.deepEqual(groups, [['a', 'b'], ['c', 'e'], ['f']]);
  assert.deepEqual(blanks, ['d']);
});

test('typo merging joins clusters', () => {
  const { groups } = groupAnswers([
    { teamId: 'a', text: 'broccoli' },
    { teamId: 'b', text: 'brocoli' },
    { teamId: 'c', text: 'Broccoli' },
  ]);
  assert.deepEqual(groups, [['a', 'c', 'b']]);
});

test('groupLabel picks the commonest spelling', () => {
  assert.equal(groupLabel(['Turkey', 'turkey', 'turkey']), 'turkey');
  assert.equal(groupLabel(['Turkey', 'turkeys']), 'Turkey');
});
