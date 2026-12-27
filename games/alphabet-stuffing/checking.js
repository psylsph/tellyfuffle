// Alphabet Stuffing: answer checks and file parsing. Pure: no I/O.

import { words, dropLeading, withinOneEdit, editDistance } from '../shared/text.js';
import { soundsAlike } from '../shared/language.js';

const ARTICLES = new Set(['the', 'a', 'an']);

/** Words of an answer with accents, case, punctuation and a leading article removed. */
export function answerWords(text) {
  return dropLeading(words(text), ARTICLES);
}

/** The form used to spot exact duplicates. */
export function answerKey(text) {
  return answerWords(text).join('');
}

/**
 * Does the answer start with the letter? The first word must; with firstOrLast,
 * the last word may instead (David Bowie counts for D and for B).
 */
export function startsWithLetter(text, letter, { firstOrLast = false } = {}) {
  const list = answerWords(text);
  if (!list.length) return false;
  const want = words(letter)[0]?.[0];
  if (!want) return false;
  if ([...list[0]][0] === want) return true;
  return firstOrLast && [...list.at(-1)][0] === want;
}

/**
 * Near match for "Same?", both at least 4 characters and not identical: one typo apart, two in
 * longer answers, or spelled as they sound.
 */
export function nearMatch(a, b) {
  if (a === b) return false;
  if ([...a].length < 4 || [...b].length < 4) return false;
  return withinOneEdit(a, b) || soundsAlike(a, b)
    || (Math.min(a.length, b.length) >= 8 && editDistance(a, b) <= 2);
}

const MARKER = /\s*\[first or last word\]\s*$/i;

/** categories.txt: one category per line, # for comments, [first or last word] marker. */
export function parseCategories(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    out.push({ name: line.replace(MARKER, '').trim(), firstOrLast: MARKER.test(line) });
  }
  return out;
}

/** letters.txt: letters in play, separated by anything; # for comments. */
export function parseLetters(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) continue;
    for (const ch of line.toUpperCase().match(/\p{L}/gu) ?? []) if (!out.includes(ch)) out.push(ch);
  }
  return out;
}
