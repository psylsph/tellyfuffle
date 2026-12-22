// One More Present game module, as registered with the hub. See AGENTS.md.
// Real presents mode: the app is the hat and the scorekeeper for actual gifts in the room.

import { createGame } from './game.js';

export default {
  id: 'one-more-present',
  name: 'One More Present',
  // One phone is enough: the captain can add players without phones. The game needs 2 players.
  minTeams: 1,
  maxTeams: 12,
  // There are real presents to win: AI teams sit this one out.
  aiTeams: false,
  create: (ctx, savedState) => createGame(ctx, savedState),
};
