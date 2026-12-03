// Piece definitions and the standard start position.
// A piece is { color: 'white' | 'black', type: 'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn' }.

export const WHITE = 'white';
export const BLACK = 'black';

export const BACK_RANK = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];

export const SYMBOLS = {
  white: { king: '♔', queen: '♕', rook: '♖', bishop: '♗', knight: '♘', pawn: '♙' },
  black: { king: '♚', queen: '♛', rook: '♜', bishop: '♝', knight: '♞', pawn: '♟' },
};

export function opponent(color) {
  return color === WHITE ? BLACK : WHITE;
}

// Board is board[row][col]; row 0 is rank 8 (black's back rank), row 7 is rank 1 (white's).
// col 0 is file a.
export function initialBoard() {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let col = 0; col < 8; col++) {
    board[0][col] = { color: BLACK, type: BACK_RANK[col] };
    board[1][col] = { color: BLACK, type: 'pawn' };
    board[6][col] = { color: WHITE, type: 'pawn' };
    board[7][col] = { color: WHITE, type: BACK_RANK[col] };
  }
  return board;
}
