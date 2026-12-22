// Odd Sprout Out's part of an AI team (the rest is hub/ai-player.js): the prompt, reading the
// reply, and locking it in. It sees only its own phone's view, so never anyone else's answer.

import { stripThinking } from '../../hub/ai.js';

const BASE =
  'You are a player in a family party game at Christmas in the United Kingdom. Everyone answers ' +
  'the same question, and you score by giving the SAME answer as most other players. Give the ' +
  'answer most British families would give. Use British words (sweets, not candy; crisps, not ' +
  'chips; Father Christmas; decorations, not ornaments). Always commit to one specific answer, ' +
  'even for opinion questions; never say it depends. Reply with the answer only: one to four ' +
  'words, or the full title of a song or film, no quotes, no full stop, no explanation.';

const EXAMPLES = [
  ['Name a fruit.', 'Apple'],
  ['What do people put on their chips?', 'Vinegar'],
  ['Name something you hang on a Christmas tree.', 'Baubles'],
  ['Name a hot drink.', 'Tea'],
];

// Questions answered with a title, which can be longer than an ordinary answer.
const ASKS_FOR_TITLE = /\b(songs?|carols?|films?|movies?|books?)\b/i;
const MAX_WORDS = 4;
const MAX_TITLE_WORDS = 9;
// How a sentence about a title starts, rather than the title itself.
const SENTENCE = /^(?:my|everyone|everybody|people|most|many|that|this|probably|definitely|the (?:best|worst|most|answer))\b/i;

const HEDGE = /\b(depends|preference|varies|subjective|opinion|personal|as an ai|i (?:can|cannot|can't|would|think)|sorry)\b/i;

// Small models drift into American English; swap the usual suspects.
const BRITISH = [
  [/\bcandy canes?\b/gi, 'candy cane'], // keep: a British word too
  [/\bcandies\b|\bcandy\b(?! cane)/gi, 'sweets'],
  [/\bcookies?\b/gi, 'biscuits'],
  [/\bornaments?\b/gi, 'decorations'],
  [/\bsanta claus\b|\bsanta\b/gi, 'Father Christmas'],
  [/\bfrench fries\b|\bfries\b/gi, 'chips'],
  [/\bmom\b/gi, 'mum'],
  [/\bsoccer\b/gi, 'football'],
  [/\bcolor\b/gi, 'colour'],
  [/\bfavorite\b/gi, 'favourite'],
];

export function britishise(text) {
  let out = text;
  for (const [re, word] of BRITISH) out = out.replace(re, word);
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Tidy a model reply into a game answer, or return null if it isn't usable.
 * @param {string} text
 * @param {{title?: boolean}} [opts] title: the question asks for a song, film or book
 */
export function cleanReply(text, { title = false } = {}) {
  let s = stripThinking(text).split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  s = s.replace(/^(answer|my answer|a)\s*[:\-]\s*/i, '')
    .replace(/\s+[(\-–—].*$/, '') // "Turkey (because...)" or "Turkey - it's tradition"
    .replace(/^["'“‘*_]+|["'”’*_]+$/g, '')
    .replace(/[.!?;:,]+$/, '')
    .trim();
  if (!s || HEDGE.test(s)) return null;
  const count = s.split(/\s+/).length;
  if (count > (title ? MAX_TITLE_WORDS : MAX_WORDS)) return null;
  if (title && count > MAX_WORDS && SENTENCE.test(s)) return null;
  // Titles keep their own words: "Santa Baby", not "Father Christmas Baby".
  const out = title ? s.charAt(0).toUpperCase() + s.slice(1) : britishise(s);
  return [...out].slice(0, 40).join('');
}

/**
 * What an AI team does on this state: null if nothing (not answering, or already locked in).
 * Built only from this team's own phone view: the question, never anyone's answers.
 */
export function turn(g, persona) {
  if (g.phase !== 'question' || !g.playing || g.myAnswer?.locked) return null;
  const title = ASKS_FOR_TITLE.test(g.question);
  return {
    key: `${g.round}:${g.question}`,
    remainingMs: g.remainingMs ?? null,
    maxTokens: title ? 24 : 16,
    // Everything before the last message is the same for every request, so the model server
    // can reuse its prompt cache; only the persona and the question are new each time.
    messages: [
      { role: 'system', content: BASE },
      ...EXAMPLES.flatMap(([q, a]) => [{ role: 'user', content: q }, { role: 'assistant', content: a }]),
      { role: 'user', content: persona.flavour ? `(${persona.flavour})\n${g.question}` : g.question },
    ],
    parse: (text) => cleanReply(text, { title }),
    submit: (act, text) => act('lock', { text: text ?? '' }),
  };
}

/** A warm-up request with the same opening as every real one, to fill the model's prompt cache. */
export function warmup() {
  const t = turn({ phase: 'question', round: 0, question: 'Name a colour.', playing: true }, {});
  return t.messages;
}
