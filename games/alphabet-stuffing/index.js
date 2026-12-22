// Alphabet Stuffing game module, as registered with the hub.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame } from './game.js';
import { parseCategories, parseLetters } from './checking.js';
import { turn, warmup } from './bot.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_CATEGORIES = parseCategories(`Boy's name
Girl's name
Music artist or band [first or last word]
Plant or flower
Fruit or vegetable
Colour
City or town
County
Country
Animal
Book character [first or last word]
Item of food`);
const DEFAULT_LETTERS = [...'ABCDEFGHIKLMNOPRSTWY'];

function readList(file, parse, fallback) {
  try {
    const list = parse(fs.readFileSync(path.join(here, file), 'utf8'));
    return list.length ? list : fallback;
  } catch (e) {
    console.warn(`Could not read ${file}: ${e.message}`);
    return fallback;
  }
}

/** Both files are read again at the start of every game, so they can be edited between games. */
export const fileConfig = {
  categories: () => readList('categories.txt', parseCategories, DEFAULT_CATEGORIES),
  letters: () => readList('letters.txt', parseLetters, DEFAULT_LETTERS),
};

export default {
  id: 'alphabet-stuffing',
  name: 'Alphabet Stuffing',
  minTeams: 3,
  maxTeams: 12,
  bots: { turn, warmup: () => warmup(fileConfig.categories()) },
  create(ctx, savedState) {
    return createGame(ctx, savedState, ctx.config ?? fileConfig);
  },
};
