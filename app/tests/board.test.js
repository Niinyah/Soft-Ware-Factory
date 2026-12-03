import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, pieceAt, select, moveTo, click, parseSquare, squareName } from '../engine/board.js';
import { BACK_RANK, WHITE, BLACK } from '../engine/pieces.js';

const FILES = 'abcdefgh';

test('AC1: new game has the standard start position and white to move', () => {
  const game = createGame();
  assert.equal(game.turn, WHITE);
  assert.equal(game.selected, null);
  for (let c = 0; c < 8; c++) {
    const f = FILES[c];
    assert.deepEqual(pieceAt(game, `${f}1`), { color: WHITE, type: BACK_RANK[c] });
    assert.deepEqual(pieceAt(game, `${f}2`), { color: WHITE, type: 'pawn' });
    assert.deepEqual(pieceAt(game, `${f}7`), { color: BLACK, type: 'pawn' });
    assert.deepEqual(pieceAt(game, `${f}8`), { color: BLACK, type: BACK_RANK[c] });
    for (let r = 3; r <= 6; r++) assert.equal(pieceAt(game, `${f}${r}`), null);
  }
  assert.equal(pieceAt(game, 'd1').type, 'queen');
  assert.equal(pieceAt(game, 'e1').type, 'king');
  assert.equal(pieceAt(game, 'd8').type, 'queen');
  assert.equal(pieceAt(game, 'e8').type, 'king');
});

test('AC2: selecting a black piece on white\'s turn is rejected', () => {
  const game = createGame();
  assert.equal(select(game, 'e7'), false);
  assert.equal(game.selected, null);
  assert.equal(click(game, 'e7'), 'ignored');
  assert.equal(game.selected, null);
});

test('AC2: rejected selection keeps an existing selection', () => {
  const game = createGame();
  select(game, 'e2');
  assert.equal(select(game, 'e7'), false);
  assert.equal(game.selected, 'e2');
});

test('AC3: white piece moves to an empty square, then it is black\'s turn', () => {
  const game = createGame();
  assert.equal(click(game, 'e2'), 'selected');
  assert.equal(click(game, 'e4'), 'moved');
  assert.deepEqual(pieceAt(game, 'e4'), { color: WHITE, type: 'pawn' });
  assert.equal(pieceAt(game, 'e2'), null);
  assert.equal(game.selected, null);
  assert.equal(game.turn, BLACK);
});

test('AC4: moving onto an opponent piece captures it and switches turn', () => {
  const game = createGame();
  click(game, 'e2'); click(game, 'e4');   // white
  click(game, 'd7'); click(game, 'd5');   // black
  assert.equal(game.turn, WHITE);
  click(game, 'e4');
  assert.equal(click(game, 'd5'), 'moved'); // white captures
  assert.deepEqual(pieceAt(game, 'd5'), { color: WHITE, type: 'pawn' });
  assert.equal(pieceAt(game, 'e4'), null);
  assert.equal(game.turn, BLACK);
  assert.equal(game.selected, null);
  const blackPawns = game.board.flat().filter(p => p && p.color === BLACK && p.type === 'pawn');
  assert.equal(blackPawns.length, 7);
});

test('AC4: moveTo returns the captured piece', () => {
  const game = createGame();
  select(game, 'a1');
  assert.deepEqual(moveTo(game, 'a8'), { color: BLACK, type: 'rook' });
  assert.equal(game.turn, BLACK);
});

test('AC5: clicking another own piece switches selection and nothing moves', () => {
  const game = createGame();
  click(game, 'e2');
  const before = JSON.stringify(game.board);
  assert.equal(click(game, 'g1'), 'selected');
  assert.equal(game.selected, 'g1');
  assert.equal(JSON.stringify(game.board), before);
  assert.equal(game.turn, WHITE);
});

test('clicking an empty square with no selection does nothing', () => {
  const game = createGame();
  const before = JSON.stringify(game);
  assert.equal(click(game, 'e4'), 'ignored');
  assert.equal(JSON.stringify(game), before);
});

test('moveTo without a selection or onto own piece is refused', () => {
  const game = createGame();
  assert.equal(moveTo(game, 'e4'), false);
  select(game, 'e1');
  assert.equal(moveTo(game, 'e2'), false);
  assert.equal(game.turn, WHITE);
});

test('square names round-trip', () => {
  assert.deepEqual(parseSquare('a8'), { row: 0, col: 0 });
  assert.deepEqual(parseSquare('h1'), { row: 7, col: 7 });
  assert.equal(squareName(6, 4), 'e2');
  assert.throws(() => parseSquare('i9'));
});
