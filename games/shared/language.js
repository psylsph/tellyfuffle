// Spelling help shared by games: is this a real word, and is one word a misspelling of another?
// Pure: the word list is passed in. Without one, every answer here is "no".

import { editDistance } from './text.js';

/** Is this a real word, name or brand? Numbers count. */
export function isKnown(word, known) {
  return /\d/.test(word) || known.has(word);
}

/**
 * Edits needed to turn one word into the other if one looks like a misspelling, else null.
 * Two real words never are: boots and books are different answers, but "gravey" can only be
 * gravy. So, for real words, `aKnown` and `bKnown` matter more than how alike they look.
 */
export function misspelling(a, b, aKnown, bKnown) {
  if (a === b) return 0;
  if ((aKnown && bKnown) || /\d/.test(a + b)) return null;
  const longest = Math.max(a.length, b.length);
  // With no real word to go by, it could be two names: be stricter.
  const oneIsReal = aKnown || bKnown;
  const allowed = longest >= 8 && oneIsReal ? 2 : longest >= (oneIsReal ? 5 : 6) ? 1 : 0;
  if (!allowed || (a[0] !== b[0] && longest < 7)) return null;
  const d = editDistance(a, b);
  if (d > allowed || (d > 1 && a[0] !== b[0])) return null;
  return d;
}

/** Roughly how a word sounds: phone and fone, or socks and sox, come out the same. */
export function soundOf(word) {
  return word
    .replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/ph/g, 'f').replace(/gh/g, '')
    .replace(/sch|sh/g, 'S').replace(/ch/g, 'C').replace(/c(?=[eiy])/g, 's').replace(/ck|c|q/g, 'k')
    .replace(/x/g, 'ks').replace(/z/g, 's').replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1').replace(/(.)e$/, '$1');
}

const consonants = (sound) => sound[0] + sound.slice(1).replace(/[aeiou]/g, '');

/** Could these be the same word written by ear? Only a hint: never join answers on this alone. */
export function soundsAlike(a, b) {
  if (a.length < 3 || b.length < 3) return false;
  const x = soundOf(a);
  const y = soundOf(b);
  if (x === y) return true;
  const cx = consonants(x);
  return cx.length >= 4 && cx === consonants(y);
}
