import test from 'node:test';
import assert from 'node:assert/strict';
import { startsWithLetter, answerKey, nearMatch, parseCategories, parseLetters } from '../games/alphabet-stuffing/checking.js';

test('"The Beatles" counts for B', () => {
  assert.ok(startsWithLetter('The Beatles', 'B', { firstOrLast: true }));
  assert.ok(startsWithLetter('The Beatles', 'B', { firstOrLast: false }), 'leading "the" is ignored anywhere');
  assert.ok(!startsWithLetter('The Beatles', 'T', { firstOrLast: false }));
});

test('"David Bowie" counts for D, and for B where first or last word is allowed', () => {
  assert.ok(startsWithLetter('David Bowie', 'D', { firstOrLast: true }));
  assert.ok(startsWithLetter('David Bowie', 'B', { firstOrLast: true }));
  assert.ok(!startsWithLetter('David Bowie', 'B', { firstOrLast: false }), 'last word only counts for some categories');
});

test('"Étienne" counts for E', () => {
  assert.ok(startsWithLetter('Étienne', 'E'));
  assert.ok(startsWithLetter('étienne', 'e'));
});

test('wrong letters are rejected', () => {
  assert.ok(!startsWithLetter('Carrot', 'B'));
  assert.ok(!startsWithLetter('An apple', 'N'), 'a leading "an" is dropped');
  assert.ok(startsWithLetter('An apple', 'A'));
  assert.ok(startsWithLetter('A', 'A'), 'a lone article is the answer');
  assert.ok(!startsWithLetter('', 'B'));
  assert.ok(!startsWithLetter('   ', 'B'));
});

test('answer keys ignore case, accents, punctuation and leading articles', () => {
  assert.equal(answerKey('The Beatles'), answerKey('beatles'));
  assert.equal(answerKey('Crème brûlée'), answerKey('creme brulee'));
  assert.equal(answerKey('A Banana!'), answerKey('banana'));
  assert.notEqual(answerKey('Martin'), answerKey('Marvin'));
});

test('near matches: Martin and Marvin are "Same?", not merged', () => {
  assert.ok(nearMatch(answerKey('Martin'), answerKey('Marvin')));
  assert.ok(!nearMatch(answerKey('Martin'), answerKey('martin')), 'exact matches are not near matches');
  assert.ok(nearMatch(answerKey('Philip'), answerKey('Fillip')), 'spelled as it sounds');
  assert.ok(nearMatch(answerKey('Cauliflower'), answerKey('Colliflower')), 'two typos in a long answer');
  assert.ok(!nearMatch(answerKey('Bob'), answerKey('Rob')), 'too short to flag');
  assert.ok(!nearMatch(answerKey('Bristol'), answerKey('Brighton')));
});

test('categories file: order, comments and the first-or-last marker', () => {
  const cats = parseCategories('# comment\nBoy\'s name\nMusic artist or band [first or last word]\n\nCountry\n');
  assert.deepEqual(cats, [
    { name: "Boy's name", firstOrLast: false },
    { name: 'Music artist or band', firstOrLast: true },
    { name: 'Country', firstOrLast: false },
  ]);
});

test('letters file: comments, spacing, case and duplicates', () => {
  assert.deepEqual(parseLetters('# no J Q U V X Z\nA B c\nd,E\nA\n'), ['A', 'B', 'C', 'D', 'E']);
});
