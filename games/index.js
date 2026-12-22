// Game registry. Add a game by importing its module and listing it here.

import oddSproutOut from './odd-sprout-out/index.js';
import alphabetStuffing from './alphabet-stuffing/index.js';
import naughtyList from './naughty-list/index.js';

export const games = [oddSproutOut, alphabetStuffing, naughtyList];

export function getGame(id) {
  return games.find((g) => g.id === id) ?? null;
}
