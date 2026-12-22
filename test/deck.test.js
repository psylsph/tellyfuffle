import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseQuestions, fileDeck } from '../games/odd-sprout-out/deck.js';

const SAMPLE = `# comment
## Christmas
Xmas one?
Xmas two?
## Food
Food one?
Food two?
Food three?
## Christmas family in-jokes
Joke one?
`;

test('sections and Christmas tagging', () => {
  const qs = parseQuestions(SAMPLE);
  assert.equal(qs.length, 6);
  assert.deepEqual(qs.filter((q) => q.christmas).map((q) => q.text), ['Xmas one?', 'Xmas two?', 'Joke one?']);
});

test('the shipped file has plenty of Christmas questions', () => {
  const qs = parseQuestions(fs.readFileSync(new URL('../games/odd-sprout-out/questions.txt', import.meta.url), 'utf8'));
  assert.ok(qs.length >= 120);
  assert.ok(qs.filter((q) => q.christmas).length >= 40);
});

test('Christmas mode only draws Christmas questions, and recycles them when used up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-'));
  try {
    fs.writeFileSync(path.join(dir, 'q.txt'), SAMPLE);
    const deck = fileDeck(path.join(dir, 'q.txt'), path.join(dir, 'used.json'));
    deck.reload();
    const xmas = new Set(['Xmas one?', 'Xmas two?', 'Joke one?']);
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push(deck.draw(Math.random, { christmas: true }));
    assert.ok(seen.every((q) => xmas.has(q)), seen.join(', '));
    assert.equal(new Set(seen.slice(0, 3)).size, 3, 'no repeats until the pool is used up');
    const all = new Set();
    for (let i = 0; i < 6; i++) all.add(deck.draw(Math.random));
    assert.ok([...all].some((q) => q.startsWith('Food')), 'normal mode uses every section');
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'used.json'), 'utf8')).length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
