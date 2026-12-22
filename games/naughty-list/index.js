// The Naughty List game module, as registered with the hub. See SPEC-naughty-list.md.
// The adults-only version needs ctx.adultContentDir (from ADULT_CONTENT_DIR); without it the game
// is the family version only.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame } from './game.js';
import { fileSource } from './statements.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export default {
  id: 'naughty-list',
  name: 'The Naughty List',
  minTeams: 2,
  maxTeams: 12,
  // Invented answers would spoil the totals: AI teams sit this game out.
  aiTeams: false,
  create(ctx, savedState) {
    const source = ctx.config ?? fileSource({ dir: here, adultDir: ctx.adultContentDir ?? null, dataDir: ctx.dataDir });
    return createGame(ctx, savedState, source);
  },
};
