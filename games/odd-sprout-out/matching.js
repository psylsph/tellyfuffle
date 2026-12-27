// Answer normalising and grouping. Pure: no I/O, no randomness.
// Folding (accents, case, punctuation), edit distance and spelling are shared with other games.
//
// Most functions take `lang`: { known: Set of real words, synonyms: Map from parseSynonyms }.
// Without it, only exact matches and single typos in longer answers are found.

import { words, dropLeading, withinOneEdit, isBlank } from '../shared/text.js';
import { isKnown, misspelling, soundsAlike } from '../shared/language.js';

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
  if (/^.{3,}men$/.test(word)) return `${word.slice(0, -3)}man`; // snowmen, binmen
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

/**
 * The words of an answer, each in the form used for matching, and whether it is a real word.
 * @returns {{word: string, real: boolean, santa?: boolean}[]}
 */
function tokens(answer, lang) {
  const list = dropLeading(words(answer), LEADING);
  const known = lang?.known;
  const out = [];
  for (let i = 0; i < list.length;) {
    const number = readNumber(list, i);
    const santa = santaWords(list, i);
    if (santa) {
      // As any other words, so typos still match.
      out.push({ word: 'father', real: true, santa: true }, { word: singularise('christmas'), real: true, santa: true });
      i += santa;
    } else if (number) {
      out.push({ word: String(number.value), real: true });
      i = number.next;
    } else {
      const single = singularise(list[i]);
      const real = !!known && (isKnown(list[i], known) || isKnown(single, known));
      out.push({ word: VARIANTS.get(single) ?? single, real });
      i += 1;
    }
  }
  return out;
}

/** Swap every word or phrase that has a synonym, longest first: "mobile phone" before "mobile". */
function swapSynonyms(list, synonyms) {
  if (!synonyms?.size) return list;
  const out = [];
  for (let i = 0; i < list.length;) {
    let n = list.length - i;
    while (n > 0 && !synonyms.has(joined(list.slice(i, i + n)))) n -= 1;
    out.push(n ? { word: synonyms.get(joined(list.slice(i, i + n))), real: true } : list[i]);
    i += n || 1;
  }
  return out;
}

const joined = (list) => list.map((t) => t.word).join('');
// "10 pies" is the same answer as "10".
const toKey = (list) => joined(list).replace(/^(\d+)(?:mince)?pies?$/, '$1');

/** An answer ready to compare: its key for exact matching, and its words as typed and swapped. */
function analyse(answer, lang) {
  const plain = tokens(answer, lang);
  const swapped = swapSynonyms(plain, lang?.synonyms);
  return {
    key: toKey(swapped) || String(answer).trim().toLowerCase(),
    plain,
    swapped,
    real: plain.every((t) => t.real) || swapped.every((t) => t.real),
  };
}

/** Normalise an answer to the form used for exact matching. */
export function normalise(answer) {
  return toKey(tokens(answer));
}

/**
 * Read synonyms.txt: "telly = tv = television" on a line, # for comments. Maps every form to one
 * of them. They are also swapped inside longer answers, so "tv guide" is "telly guide".
 */
export function parseSynonyms(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const forms = line.split('=').map((f) => normalise(f)).filter(Boolean);
    if (forms.length < 2) continue;
    // Lines that share a form are all one answer.
    const to = forms.map((f) => map.get(f)).find(Boolean) ?? forms[0];
    const old = new Set(forms.map((f) => map.get(f)).filter(Boolean));
    for (const [k, v] of map) if (old.has(v)) map.set(k, to);
    for (const f of forms) map.set(f, to);
  }
  return map;
}

/** Whether two normalised forms may be joined as a typo of each other. */
export function typoMatch(a, b) {
  if (a === b) return true;
  const ca = [...a];
  const cb = [...b];
  if (ca.length < 6 || cb.length < 6) return false;
  if (ca[0] !== cb[0]) return false;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  if (neverSame(a, b)) return false;
  const title = TITLES.find((t) => a.startsWith(t) && b.startsWith(t) && a !== t && b !== t);
  if (title) return typoMatch(a.slice(title.length), b.slice(title.length));
  return withinOneEdit(a, b);
}

/** One letter apart, but never the same: see NEVER_TYPOS. */
const neverSame = (a, b) => NEVER_TYPOS.some(([x, y]) => a.replace(x, y) === b || b.replace(x, y) === a);

/** Edits apart if one answer is a misspelling of the other, else null. Takes analysed answers. */
function typoDistance(a, b, lang) {
  if (a.key === b.key) return 0;
  if (!lang?.known?.size) return typoMatch(a.key, b.key) ? 1 : null;
  if ((a.real && b.real) || neverSame(a.key, b.key)) return null;
  const found = [wordTypos(a.plain, b.plain), wordTypos(a.swapped, b.swapped)].filter((d) => d != null);
  if (found.length) return Math.min(...found);
  // "Christmastree" and "Chrismas tree": spaces in different places as well.
  return a.plain.length !== b.plain.length && typoMatch(a.key, b.key) ? 1 : null;
}

/** Total edits if every word matches or is a misspelling of the one in its place, else null. */
function wordTypos(a, b) {
  if (a.length !== b.length) return null;
  let total = 0;
  for (const [i, x] of a.entries()) {
    const d = misspelling(x.word, b[i].word, x.real, b[i].real);
    if (d == null) return null;
    total += d;
  }
  return total;
}

/** True when two raw answers would be put in the same group. */
export function sameAnswer(a, b, lang) {
  return typoDistance(analyse(a, lang), analyse(b, lang), lang) != null;
}

/**
 * Group answers automatically.
 * @param {Array<{teamId: string, text: string}>} answers in a stable order
 * @returns {{groups: string[][], blanks: string[]}} team id lists
 */
export function groupAnswers(answers, lang) {
  const blanks = [];
  const byKey = new Map(); // key -> { a: analysed answer, ids: team ids }, insertion ordered
  for (const { teamId, text } of answers) {
    if (isBlank(text)) { blanks.push(teamId); continue; }
    const a = analyse(text, lang);
    if (!byKey.has(a.key)) byKey.set(a.key, { a, ids: [] });
    byKey.get(a.key).ids.push(teamId);
  }
  const list = [...byKey.values()];
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (i, j) => {
    const [ri, rj] = [find(i), find(j)];
    if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
  };
  // A misspelling goes with the one real answer it is closest to. If two are equally close
  // (carot: carrot or carol?) it stays apart, and two real answers are never joined through it.
  const settled = new Set();
  for (const [i, x] of list.entries()) {
    if (x.a.real) { settled.add(i); continue; }
    const near = list.map((y, j) => ({ j, d: y.a.real ? typoDistance(x.a, y.a, lang) : null }))
      .filter((n) => n.d != null).sort((m, n) => m.d - n.d);
    if (!near.length) continue;
    settled.add(i);
    if (near.length === 1 || near[0].d < near[1].d) join(i, near[0].j);
  }
  // Those with no real answer to go with may match each other.
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (!settled.has(i) && !settled.has(j) && typoDistance(list[i].a, list[j].a, lang) != null) join(i, j);
    }
  }
  const merged = new Map();
  list.forEach((x, i) => {
    const r = find(i);
    if (!merged.has(r)) merged.set(r, []);
    merged.get(r).push(...x.ids);
  });
  return { groups: [...merged.values()], blanks };
}

/** Father Christmas as one word, so he isn't taken for a kind of Christmas. */
const oneSanta = (list) => list.filter((t, i) => !(t.santa && list[i - 1]?.santa && t.word !== 'father'))
  .map((t) => (t.santa ? { word: 'santa', real: true } : t));

/**
 * Not sure enough to join two answers, but worth asking the captain "Same?":
 * - one is the start or end of the other: turkey and roast turkey, remote and remote control
 * - a misspelling that could be more than one thing, or that sounds the same: fone and phone
 * - long real words one letter apart: turkey and turnkey
 */
export function maybeSame(a, b, lang) {
  const [x, y] = [analyse(a, lang), analyse(b, lang)];
  if (x.key === y.key || neverSame(x.key, y.key)) return false;
  if (typoDistance(x, y, lang) != null) return true;
  const [xs, ys] = [oneSanta(x.plain), oneSanta(y.plain)];
  const [short, long] = xs.length <= ys.length ? [xs, ys] : [ys, xs];
  if (short.length === long.length) {
    const differ = short.map((w, i) => [w, long[i]]).filter(([v, w]) => v.word !== w.word);
    if (differ.length !== 1) return false;
    const [v, w] = differ[0];
    if (/\d/.test(v.word + w.word)) return false;
    if (!(v.real && w.real) && soundsAlike(v.word, w.word)) return true;
    return typoMatch(v.word, w.word);
  }
  // "Santa's sleigh" isn't a kind of Santa, and one short word says too little.
  const text = short.map((w) => w.word).join(' ');
  if (text.length < 3 || /^\d+$/.test(text)) return false;
  const all = long.map((w) => w.word).join(' ');
  if (all.endsWith(` ${text}`)) return true;
  const longText = xs === long ? a : b;
  return long.length - short.length === 1 && all.startsWith(`${text} `) && !/['’]s?\s/i.test(longText);
}

/**
 * Which groups to ask the captain about.
 * @param {{id: string, texts: string[]}[]} groups
 * @param {Set<string>} [no] pairs the captain has turned down, as pairKey
 * @returns {{a: string, b: string}[]} group ids
 */
export function suggestPairs(groups, lang, no = new Set()) {
  const out = [];
  for (const [i, g] of groups.entries()) {
    for (const h of groups.slice(i + 1)) {
      const pairs = g.texts.flatMap((t) => h.texts.map((u) => [t, u]));
      if (pairs.some(([t, u]) => no.has(pairKey(t, u)))) continue;
      if (pairs.some(([t, u]) => maybeSame(t, u, lang))) out.push({ a: g.id, b: h.id });
    }
  }
  return out;
}

/** The same for either order, to remember a pair of answers. */
export const pairKey = (a, b) => [normalise(a), normalise(b)].sort().join('|');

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
