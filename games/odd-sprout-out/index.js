// Odd Sprout Out game module, as registered with the hub.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame } from './game.js';
import { fileDeck } from './deck.js';
import { turn, warmup } from './bot.js';

const here = path.dirname(fileURLToPath(import.meta.url));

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
    return createGame(ctx, savedState, deck);
  },
};
