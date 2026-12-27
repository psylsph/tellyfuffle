// Alphabet Stuffing's part of an AI team (the rest is hub/ai-player.js). It asks for every
// category in one JSON object, then checks each answer here: the model is told to leave blanks
// rather than invent things, and anything that doesn't start with the letter is dropped. It asks
// for two answers each and picks one, or both AI teams would hand in much the same sheet.

import { startsWithLetter } from './checking.js';
import { stripThinking } from '../../hub/ai.js';

const MAX_LEN = 40;

/**
 * Find the JSON object in a reply (it may be wrapped in a code fence or chatter). A reply cut
 * off by the token limit keeps its complete "key": "value" pairs.
 */
function jsonObject(text) {
  const s = stripThinking(text).replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{');
  if (start < 0) return null;
  const end = s.lastIndexOf('}');
  if (end > start) {
    try {
      const j = JSON.parse(s.slice(start, end + 1));
      return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
    } catch { /* fall through to salvage */ }
  }
  const pairs = [...s.slice(start).matchAll(/("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"|\[[^\][]*\])/g)];
  if (!pairs.length) return null;
  const out = {};
  for (const [, k, v] of pairs) {
    try { out[JSON.parse(k)] = JSON.parse(v); } catch { /* skip a broken pair */ }
  }
  return Object.keys(out).length ? out : null;
}

const keyOf = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Read the model's JSON into one answer per category ('' where blank or unusable).
 * A category may have several answers: one of the usable ones is picked at random.
 * Returns null if the reply isn't a JSON object at all (so it is asked again).
 */
export function parseAnswers(text, categories, letter, random = Math.random) {
  const obj = jsonObject(text);
  if (!obj) return null;
  const byKey = new Map(Object.entries(obj).map(([k, v]) => [keyOf(k), v]));
  return categories.map((cat, i) => {
    const given = byKey.get(keyOf(cat.name)) ?? byKey.get(String(i + 1));
    const usable = [given].flat().map((v) => tidy(v, letter, cat)).filter(Boolean);
    return usable[Math.floor(random() * usable.length)] ?? '';
  });
}

/** One answer, tidied, or '' if it isn't usable. */
function tidy(v, letter, cat) {
  if (typeof v !== 'string') return '';
  v = v.replace(/\s+/g, ' ').replace(/^["'“‘]+|["'”’]+$/g, '').replace(/[.!?;:,]+$/, '').trim();
  if (!v || /^(none|n\/a|-+|no answer|unknown)$/i.test(v)) return '';
  if ([...v].length > MAX_LEN) return '';
  return startsWithLetter(v, letter, cat) ? v : '';
}

/**
 * What an AI team does on this state: null if nothing (not answering, or already done).
 * Built only from this team's own phone view: the letter and categories, never anyone's answers.
 */
export function turn(g) {
  if (g.phase !== 'answering' || !g.playing || g.myDone) return null;
  const letter = g.letter;
  const categories = g.categories;
  const template = Object.fromEntries(categories.map((c) => [c.name, ['', '']]));
  return {
    key: `${g.round}:${letter}`,
    remainingMs: g.remainingMs ?? null,
    limitMs: 180_000, // with no time limit: twelve answers take a slow model a while
    maxTokens: 640,
    messages: [
      {
        role: 'system',
        // The same for every request (no letter here), so the model server can reuse its cache.
        content: 'You are playing a British word game. For each category, give two different real ' +
          'examples that start with the given letter. Use British examples where you can (English ' +
          'counties, British towns, British spellings). If you are not sure of a real one, leave ' +
          'an empty string: never invent a word, name or place. Reply with only a JSON ' +
          'object whose keys are the category names exactly as given, and nothing else.',
      },
      { role: 'user', content: `Letter: ${letter}\n${JSON.stringify(template)}` },
    ],
    parse: (text, random) => parseAnswers(text, categories, letter, random),
    submit: (act, answers) => {
      const list = answers ?? categories.map(() => '');
      act('draft', { answers: list });
      act('done', { answers: list });
    },
  };
}

/** A warm-up request with the same opening as every real one, to fill the model's prompt cache. */
export function warmup(categories = []) {
  return turn({ phase: 'answering', round: 0, letter: 'A', categories, playing: true }).messages;
}
