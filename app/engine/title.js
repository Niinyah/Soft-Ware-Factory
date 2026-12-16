// Browser tab title for a game state. Pure logic, no DOM.

import { WHITE } from './pieces.js';

// 'White to move' or 'Black to move', depending on whose turn it is.
export function tabTitle(game) {
  return `${game.turn === WHITE ? 'White' : 'Black'} to move`;
}
