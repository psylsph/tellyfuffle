import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalise, sameAnswer, groupAnswers, groupLabel, maybeSame, parseSynonyms, suggestPairs, pairKey } from '../games/odd-sprout-out/matching.js';
import { fileLanguage } from '../games/odd-sprout-out/index.js';

const lang = fileLanguage(null); // the real word lists and synonyms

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
  test(`matches: ${a} / ${b}`, () => {
    assert.ok(sameAnswer(a, b, lang));
    assert.ok(sameAnswer(a, b), 'without the word lists too');
  });
}
for (const [a, b] of SHOULD_NOT) {
  test(`does not match: ${a} / ${b}`, () => {
    assert.ok(!sameAnswer(a, b, lang));
    assert.ok(!maybeSame(a, b, lang), 'not worth asking about either');
    assert.ok(!sameAnswer(a, b), 'without the word lists too');
  });
}

test('misspellings are joined, and synonyms, with the word lists', () => {
  for (const [a, b] of [
    ['gravy', 'gravey'], ['carrot', 'carot'], ['turkey', 'turky'], ['chocolate', 'choclate'], ['scissors', 'sissors'],
    ['batteries', 'battrys'], ['cranberry sauce', 'cranbury sause'], ['cauliflower', 'colliflower'],
    ['sellotape', 'cellotape'], ['pigs in blankets', 'pigs in blankits'], ['tooth brush', 'toothbrush'],
    ['telly', 'TV'], ['sofa', 'settee'], ['Sprouts', 'brussel sprout'], ['mobile phone', 'phone'],
    ['Yorkshires', 'yorkie pud'], ['Yorkshire pudding', 'yorkshire puding'], ['TV remote', 'the remote control'],
    ['xmas tree', 'Christmas tree'], ['snowman', 'snowmen'],
  ]) assert.ok(sameAnswer(a, b, lang), `${a} / ${b}`);
});

test('two real words are different answers, however alike they look', () => {
  for (const [a, b] of [
    ['boots', 'books'], ['bread', 'beard'], ['wine', 'wipe'], ['turkey', 'turnkey'], ['carrot', 'parrot'],
    ['slippers', 'flippers'], ['Shrek', 'shriek'], ['Dasher', 'Dancer'], ['Twix', 'twin'], ['mouse', 'moose'],
    ['Grandad', 'Grandpa'], ['yorkshire terrier', 'yorkshire pudding'], ['tea towel', 'tea'],
  ]) assert.ok(!sameAnswer(a, b, lang), `${a} / ${b}`);
});

test('"Same?" is asked when the computer is not sure', () => {
  for (const [a, b] of [['turkey', 'roast turkey'], ['fone', 'phone'], ['necklace', 'neckless'], ['turkey', 'turnkey']]) {
    assert.ok(!sameAnswer(a, b, lang), `${a} / ${b} not joined`);
    assert.ok(maybeSame(a, b, lang), `${a} / ${b} asked`);
    assert.ok(maybeSame(b, a, lang), 'either way round');
  }
  for (const [a, b] of [['telly', 'TV'], ['cat', 'hat'], ['7', '7 dwarfs'], ['boots', 'books'], ['turkey', 'sprouts']]) {
    assert.ok(!maybeSame(a, b, lang), `${a} / ${b} not asked`);
  }
  const groups = [{ id: 'x', texts: ['Turkey', 'turkeys'] }, { id: 'y', texts: ['Roast turkey'] }, { id: 'z', texts: ['Ham'] }];
  assert.deepEqual(suggestPairs(groups, lang), [{ a: 'x', b: 'y' }]);
  assert.deepEqual(suggestPairs(groups, lang, new Set([pairKey('roast turkey', 'turkey')])), []);
});

test('a misspelling goes with the closest real word, and never joins two', () => {
  const g = (...t) => groupAnswers(t.map((text) => ({ teamId: text, text })), lang).groups;
  assert.deepEqual(g('carrot', 'carot', 'Carrots'), [['carrot', 'Carrots', 'carot']]);
  assert.deepEqual(g('carrot', 'carot', 'carol'), [['carrot'], ['carot'], ['carol']], 'could be either');
  assert.deepEqual(g('turkey', 'turky', 'turnkey'), [['turkey', 'turky'], ['turnkey']]);
  assert.deepEqual(g('brocolli', 'brocoli'), [['brocolli', 'brocoli']], 'both wrong, same answer');
});

test('synonyms.txt: comments, shared lines, and the family\'s own in the data folder', () => {
  const map = parseSynonyms('# telly = radio\ntelly = TV\ntv = the goggle box\nalone\n');
  assert.equal(new Set(['telly', 'tv', 'gogglebox'].map((w) => map.get(w))).size, 1);
  assert.equal(map.size, 3);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-syn-'));
  fs.writeFileSync(path.join(dir, 'synonyms.txt'), 'Nanny Pat = Nan\n');
  const own = fileLanguage(dir);
  assert.ok(sameAnswer('Nan', 'nanny pat', own));
  assert.ok(sameAnswer('telly', 'tv', own), 'as well as ours');
  assert.ok(!sameAnswer('Nan', 'nanny pat', lang));
  fs.rmSync(dir, { recursive: true });
});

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
