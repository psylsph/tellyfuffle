// Answer normalising and grouping. Pure: no I/O, no randomness.
// Folding (accents, case, punctuation) and edit distance are shared with other games.

import { words, dropLeading, withinOneEdit, isBlank } from '../shared/text.js';

export { withinOneEdit, isBlank };

const UNITS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen',
];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
// Every number below 100 as one word. Folding turns "twenty-one" into "twentyone".
const SMALL = new Map(UNITS.map((w, i) => [w, i]));
SMALL.set('fourty', 40); // a common misspelling
TENS.forEach((ten, t) => {
  for (let u = 0; u <= 9; u++) SMALL.set(ten + (u ? UNITS[u] : ''), (t + 2) * 10 + u);
});
const SCALES = new Map([['thousand', 1000], ['million', 1_000_000]]);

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

// Spellings of the same thing that are too far apart for the one-typo rule.
const VARIANTS = new Map(Object.entries({ rudolf: 'rudolph' }));

// Santa, Santa Claus and Father Christmas are one person, including in "Santa's sleigh"
// (folding turns "Santa's" into "santas" and "Christmas's" into "christmass").
const SANTA = /^santas?$/;
const CLAUS = /^(?:claus|clause|clauss|clauses|claws|klaus)$/;
const CHRISTMAS = /^(?:christmass?|xmas|xmass)$/;

/** How many words from list[i] name Father Christmas: 0, 1 or 2. */
function santaWords(list, i) {
  const next = list[i + 1] ?? '';
  if (SANTA.test(list[i])) return CLAUS.test(next) ? 2 : 1;
  if (/^santaclaus[es]?$/.test(list[i])) return 1;
  return list[i] === 'father' && CHRISTMAS.test(next) ? 2 : 0;
}

// One letter apart, but different answers: never joined as a typo.
const NEVER_TYPOS = [['grandma', 'grandpa'], ['grandma', 'granda']];

// "Uncle Bob" and "Uncle Rob" are different people: only the name after the title is compared.
// Longer titles first, so "auntie" isn't read as "aunt".
const TITLES = ['auntie', 'aunty', 'aunt', 'uncle', 'cousin', 'grandma', 'grandpa', 'grandad', 'granny', 'nanny'];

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

/**
 * Read a number starting at list[i]: digits, words up to the millions, dozens.
 * Returns { value, next } where next is the index after it, or null if there isn't one.
 */
function readNumber(list, i) {
  if (list[i] === 'half') {
    const at = list[i + 1] === 'a' ? i + 2 : i + 1;
    return list[at] === 'dozen' ? { value: 6, next: at + 1 } : null;
  }
  let total = 0; // finished thousands and millions
  let part = null; // the part below a thousand being read
  let open = true; // whether a number below 100 may come next
  let j = i;
  for (; j < list.length; j++) {
    const w = list[j];
    if (w === 'and' && j > i && open && SMALL.has(list[j + 1])) continue;
    if (open && SMALL.has(w)) {
      let n = SMALL.get(w);
      const unit = SMALL.get(list[j + 1]);
      if (n >= 20 && n % 10 === 0 && unit >= 1 && unit <= 9) { n += unit; j++; }
      part = (part ?? 0) + n;
      open = false;
    } else if (j === i && /^\d+$/.test(w)) {
      if (w.length > 15) return null; // too long to be exact
      part = Number(w);
      open = false;
    } else if (w === 'hundred' && (part ?? 1) < 100) {
      part = (part ?? 1) * 100;
      open = true;
    } else if (w === 'dozen') {
      if (open && j > i) break;
      return { value: total + (part ?? 1) * 12, next: j + 1 };
    } else if (SCALES.has(w) && (part != null || j === i)) {
      total += (part ?? 1) * SCALES.get(w);
      part = null;
      open = true;
    } else break;
  }
  return j > i ? { value: total + (part ?? 0), next: j } : null;
}

/** Normalise an answer to the form used for exact matching. */
export function normalise(answer) {
  const list = dropLeading(words(answer), LEADING);
  let out = '';
  for (let i = 0; i < list.length;) {
    const number = readNumber(list, i);
    const santa = santaWords(list, i);
    if (santa) {
      out += 'father' + singularise('christmas'); // as any other word, so typos still match
      i += santa;
    } else if (number) {
      out += number.value;
      i = number.next;
    } else {
      const word = singularise(list[i]);
      out += VARIANTS.get(word) ?? word;
      i += 1;
    }
  }
  // "10 pies" is the same answer as "10".
  return out.replace(/^(\d+)(?:mince)?pies?$/, '$1');
}

/** Whether two normalised forms may be joined as a typo of each other. */
export function typoMatch(a, b) {
  if (a === b) return true;
  const ca = [...a];
  const cb = [...b];
  if (ca.length < 6 || cb.length < 6) return false;
  if (ca[0] !== cb[0]) return false;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  for (const [x, y] of NEVER_TYPOS) {
    if (a.replace(x, y) === b || b.replace(x, y) === a) return false;
  }
  const title = TITLES.find((t) => a.startsWith(t) && b.startsWith(t) && a !== t && b !== t);
  if (title) return typoMatch(a.slice(title.length), b.slice(title.length));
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
