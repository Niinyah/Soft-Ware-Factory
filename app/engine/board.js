// Game state: board, turn and selection. Pure logic, no DOM.
// No move validation yet: a selected piece may move to any empty square or
// any square holding an opponent's piece.

import { WHITE, initialBoard, opponent } from './pieces.js';

const FILES = 'abcdefgh';

// 'e2' -> { row: 6, col: 4 }
export function parseSquare(name) {
  const col = FILES.indexOf(name[0]);
  const rank = Number(name[1]);
  if (name.length !== 2 || col < 0 || !(rank >= 1 && rank <= 8)) {
    throw new Error(`Invalid square: ${name}`);
  }
  return { row: 8 - rank, col };
}

// { row: 6, col: 4 } -> 'e2'
export function squareName(row, col) {
  return FILES[col] + (8 - row);
}

export function createGame() {
  return { board: initialBoard(), turn: WHITE, selected: null };
}

// Reset an existing game object in place to the start position: fresh board,
// white to move, no selection. Returns the same game object.
export function resetGame(game) {
  const fresh = createGame();
  game.board = fresh.board;
  game.turn = fresh.turn;
  game.selected = fresh.selected;
  return game;
}

export function pieceAt(game, square) {
  const { row, col } = parseSquare(square);
  return game.board[row][col];
}

// Select a piece of the side to move. Returns true if selected; rejects
// empty squares and the opponent's pieces (selection is left unchanged).
export function select(game, square) {
  const piece = pieceAt(game, square);
  if (!piece || piece.color !== game.turn) return false;
  game.selected = square;
  return true;
}

// Move the selected piece to `square` (empty or opponent's piece, which is
// captured). Clears the selection and switches the turn. Returns the captured
// piece, or null. Returns false if the move is not allowed.
export function moveTo(game, square) {
  if (!game.selected) return false;
  const target = pieceAt(game, square);
  if (target && target.color === game.turn) return false;
  const from = parseSquare(game.selected);
  const to = parseSquare(square);
  game.board[to.row][to.col] = game.board[from.row][from.col];
  game.board[from.row][from.col] = null;
  game.selected = null;
  game.turn = opponent(game.turn);
  return target ?? null;
}

// Handle a click on a square, as the UI does:
// - own piece: select it (or switch selection)
// - with a selection, empty square or opponent's piece: move there
// - otherwise: nothing happens
// Returns 'selected', 'moved' or 'ignored'.
export function click(game, square) {
  const piece = pieceAt(game, square);
  if (piece && piece.color === game.turn) {
    select(game, square);
    return 'selected';
  }
  if (game.selected) {
    moveTo(game, square);
    return 'moved';
  }
  return 'ignored';
}
