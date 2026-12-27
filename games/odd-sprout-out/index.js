// Odd Sprout Out game module, as registered with the hub.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame } from './game.js';
import { fileDeck } from './deck.js';
import { turn, warmup } from './bot.js';
import { parseSynonyms } from './matching.js';
import { knownWords } from '../shared/load-words.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Real words, and synonyms.txt with the family's own from the data folder if there is one. */
export function fileLanguage(dataDir) {
  const files = [path.join(here, 'synonyms.txt')];
  if (dataDir && fs.existsSync(path.join(dataDir, 'synonyms.txt'))) files.push(path.join(dataDir, 'synonyms.txt'));
  let text = '';
  for (const file of files) {
    try {
      text += `${fs.readFileSync(file, 'utf8')}\n`;
    } catch (e) {
      console.warn(`Could not read ${file}: ${e.message}`);
    }
  }
  return { known: knownWords(), synonyms: parseSynonyms(text) };
}

export default {
  id: 'odd-sprout-out',
  name: 'Odd Sprout Out',
  minTeams: 3,
  maxTeams: 12,
  bots: { turn, warmup },
  create(ctx, savedState) {
    const deck = ctx.deck ?? fileDeck(
      path.join(here, 'questions.txt'),
      ctx.dataDir ? path.join(ctx.dataDir, 'used.json') : null,
    );
    deck.reload();
    return createGame(ctx, savedState, deck, () => fileLanguage(ctx.dataDir));
  },
};
