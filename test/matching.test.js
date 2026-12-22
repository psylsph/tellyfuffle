import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, sameAnswer, groupAnswers, groupLabel } from '../games/odd-sprout-out/matching.js';

const SHOULD_MATCH = [
  ['Mince pies', 'mince pie'],
  ['The Beatles', 'beatles'],
  ['ice-cream', 'icecream'],
  ['seven', '7'],
  ['brocoli', 'broccoli'],
  ['Rudolph', 'Rudolf'],
  ['Santa', 'Father Christmas'],
  ['Santa Claus', 'Father Christmas'],
  ['Santa', 'santa clause'],
  ['Father Xmas', 'Father Chrismas'],
  ["Santa's sleigh", "Father Christmas's sleigh"],
  ['Santa hat', 'A Santa Claus hat'],
  ['twenty one', '21'],
  ['twenty-one', '21'],
  ['thirty', '30'],
  ['a hundred', '100'],
  ['one hundred and one', '101'],
  ['two hundred and fifty', '250'],
  ['a thousand', '1,000'],
  ['a million', '1000000'],
  ['a dozen', '12'],
  ['two dozen', '24'],
  ['half a dozen', '6'],
  ['10 pies', 'ten'],
  ['10pies', 'ten mince pies'],
  ['Granddad', 'Grandad'],
  ['Auntie Margaret', 'Auntie Margret'],
];
const SHOULD_NOT = [
  ['horse', 'house'],
  ['goose', 'moose'],
  ['1990', '1991'],
  ['cat', 'hat'],
  ['Grandma', 'Grandpa'],
  ['My grandma', 'Grandpas'],
  ["Grandma's snoring", "Grandpa's snoring"],
  ['Uncle Bob', 'Uncle Rob'],
  ['Santa', 'Christmas'],
  ['Santa', 'Father'],
  ['Santa', 'Santander'],
  ['Santa', "Santa's sleigh"],
  ['twenty', 'twenty one'],
  ['dozens', '12'],
  ['hundreds and thousands', '1100'],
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

test('Grandma and Grandpa stay apart, even with Granda between them', () => {
  const texts = ['Grandma', 'Grandpa', 'Dad', 'Dad', 'Granda'];
  const { groups } = groupAnswers(texts.map((text, i) => ({ teamId: String(i), text })));
  assert.deepEqual(groups, [['0'], ['1', '4'], ['2', '3']]);
});

test('numbers inside longer answers', () => {
  assert.equal(normalise('A Hundred and One Dalmatians'), '101dalmatian');
  assert.equal(normalise('seven up'), '7up');
  assert.equal(normalise('hundreds and thousands'), 'hundredandthousand');
  assert.equal(normalise('salt and vinegar'), 'saltandvinegar');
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
