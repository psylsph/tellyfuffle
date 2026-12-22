// Answer normalising and grouping. Pure: no I/O, no randomness.
// Folding (accents, case, punctuation) and edit distance are shared with other games.

import { words, dropLeading, withinOneEdit, isBlank } from '../shared/text.js';

export { withinOneEdit, isBlank };

const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen', 'twenty',
];
const NUMBERS = new Map(NUMBER_WORDS.map((w, i) => [w, String(i)]));
const LEADING = new Set(['a', 'an', 'the', 'my']);

const IRREGULAR = new Map(Object.entries({
  geese: 'goose', mice: 'mouse', children: 'child', men: 'man', women: 'woman',
  teeth: 'tooth', feet: 'foot', people: 'person', oxen: 'ox', lice: 'louse',
  knives: 'knife', wives: 'wife', lives: 'life', leaves: 'leaf', loaves: 'loaf',
  wolves: 'wolf', elves: 'elf', shelves: 'shelf', halves: 'half', calves: 'calf',
  scarves: 'scarf', thieves: 'thief', hooves: 'hoof', canoes: 'canoe', oboes: 'oboe',
  cookies: 'cookie', movies: 'movie', zombies: 'zombie', hoodies: 'hoodie',
  onesies: 'onesie', selfies: 'selfie', smoothies: 'smoothie', budgies: 'budgie',
}));

/** Turn one word into its singular form, using simple English rules. */
export function singularise(word) {
  if (IRREGULAR.has(word)) return IRREGULAR.get(word);
  if (word.length <= 3 || !word.endsWith('s') || /\d/.test(word)) return word;
  if (/(ss|us|is)$/.test(word)) return word;
  if (word.endsWith('ies')) return word.length > 4 ? word.slice(0, -3) + 'y' : word.slice(0, -1);
  if (/(ches|shes|sses|xes|zzes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('oes') && word.length > 5) return word.slice(0, -2);
  return word.slice(0, -1);
}

/** Normalise an answer to the form used for exact matching. */
export function normalise(answer) {
  const list = dropLeading(words(answer), LEADING);
  return list.map((w) => NUMBERS.get(w) ?? singularise(w)).join('');
}

/** Whether two normalised forms may be joined as a typo of each other. */
export function typoMatch(a, b) {
  if (a === b) return true;
  const ca = [...a];
  const cb = [...b];
  if (ca.length < 6 || cb.length < 6) return false;
  if (ca[0] !== cb[0]) return false;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  return withinOneEdit(a, b);
}

/** True when two raw answers would be put in the same group. */
export function sameAnswer(a, b) {
  return typoMatch(keyFor(a), keyFor(b));
}

function keyFor(text) {
  const n = normalise(text);
  return n || String(text).trim().toLowerCase();
}

/**
 * Group answers automatically.
 * @param {Array<{teamId: string, text: string}>} answers in a stable order
 * @returns {{groups: string[][], blanks: string[]}} team id lists
 */
export function groupAnswers(answers) {
  const blanks = [];
  const byKey = new Map(); // key -> team ids, insertion ordered
  for (const { teamId, text } of answers) {
    if (isBlank(text)) { blanks.push(teamId); continue; }
    const key = keyFor(text);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(teamId);
  }
  // Union-find over distinct keys for one-typo matches.
  const keys = [...byKey.keys()];
  const parent = keys.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      if (typoMatch(keys[i], keys[j])) {
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
      }
    }
  }
  const merged = new Map();
  keys.forEach((k, i) => {
    const r = find(i);
    if (!merged.has(r)) merged.set(r, []);
    merged.get(r).push(...byKey.get(k));
  });
  return { groups: [...merged.values()], blanks };
}

/** The label to show for a group: its most common raw answer, first seen wins ties. */
export function groupLabel(texts) {
  const counts = new Map();
  for (const t of texts) {
    const clean = String(t).trim().replace(/\s+/g, ' ');
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  let best = '';
  let bestN = 0;
  for (const [t, n] of counts) if (n > bestN) { best = t; bestN = n; }
  return best;
}
