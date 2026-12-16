// Save and load a game as a JSON string. Pure logic, no DOM.
// Format: { "board": [[piece|null x8] x8], "turn": "white"|"black", "selectedPiece": "e2"|null }
// A piece is { "color": "white"|"black", "type": "king"|"queen"|... }.

import { WHITE, BLACK } from './pieces.js';
import { parseSquare } from './board.js';

export const SAVE_KEY = 'savedGame';

const COLORS = [WHITE, BLACK];
const TYPES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];

export function serializeGame(game) {
  return JSON.stringify({
    board: game.board.map((row) => row.map((p) => (p ? { color: p.color, type: p.type } : null))),
    turn: game.turn,
    selectedPiece: game.selected,
  });
}

function invalid(reason) {
  return new Error(`Invalid saved game: ${reason}`);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Parse a saved game string. Returns a new game object, or throws an Error if
// the string is not a valid saved game.
export function deserializeGame(text) {
  if (typeof text !== 'string') throw invalid('not a string');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw invalid('not JSON');
  }
  if (!isPlainObject(data)) throw invalid('not an object');
  for (const key of ['board', 'turn', 'selectedPiece']) {
    if (!(key in data)) throw invalid(`missing "${key}"`);
  }

  const { board, turn, selectedPiece } = data;
  if (!Array.isArray(board) || board.length !== 8) throw invalid('board must have 8 rows');
  const restored = board.map((row) => {
    if (!Array.isArray(row) || row.length !== 8) throw invalid('each board row must have 8 squares');
    return row.map((p) => {
      if (p === null) return null;
      if (!isPlainObject(p) || !COLORS.includes(p.color) || !TYPES.includes(p.type)) {
        throw invalid('bad piece');
      }
      return { color: p.color, type: p.type };
    });
  });

  if (!COLORS.includes(turn)) throw invalid('bad turn');

  if (selectedPiece !== null) {
    if (typeof selectedPiece !== 'string') throw invalid('bad selectedPiece');
    let sq;
    try {
      sq = parseSquare(selectedPiece);
    } catch {
      throw invalid('bad selectedPiece');
    }
    const piece = restored[sq.row][sq.col];
    if (!piece || piece.color !== turn) throw invalid('selectedPiece is not a piece of the side to move');
  }

  return { board: restored, turn, selected: selectedPiece };
}
