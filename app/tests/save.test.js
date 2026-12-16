import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, click, pieceAt } from '../engine/board.js';
import { WHITE, BLACK } from '../engine/pieces.js';
import { serializeGame, deserializeGame, SAVE_KEY } from '../engine/save.js';

test('save key is "savedGame"', () => {
  assert.equal(SAVE_KEY, 'savedGame');
});

test('save format is JSON with keys board, turn, selectedPiece', () => {
  const game = createGame();
  click(game, 'e2');
  const data = JSON.parse(serializeGame(game));
  assert.deepEqual(Object.keys(data).sort(), ['board', 'selectedPiece', 'turn']);
  assert.equal(data.turn, WHITE);
  assert.equal(data.selectedPiece, 'e2');
  assert.equal(data.board.length, 8);
});

test('AC1: after some moves, board and turn survive a round trip', () => {
  const game = createGame();
  for (const [from, to] of [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3']]) {
    click(game, from);
    click(game, to);
  }
  const loaded = deserializeGame(serializeGame(game));
  assert.deepEqual(loaded.board, game.board);
  assert.equal(loaded.turn, BLACK);
  assert.equal(loaded.turn, game.turn);
  assert.equal(loaded.selected, null);
  assert.deepEqual(pieceAt(loaded, 'f3'), { color: WHITE, type: 'knight' });
  assert.equal(pieceAt(loaded, 'g1'), null);
});

test('AC1: a selected piece survives a round trip', () => {
  const game = createGame();
  click(game, 'e2');
  click(game, 'e4');
  click(game, 'd7');
  const loaded = deserializeGame(serializeGame(game));
  assert.deepEqual(loaded, game);
  assert.equal(loaded.selected, 'd7');
});

test('AC1: loaded game is independent of the original', () => {
  const game = createGame();
  const loaded = deserializeGame(serializeGame(game));
  click(loaded, 'e2');
  click(loaded, 'e4');
  assert.deepEqual(pieceAt(game, 'e2'), { color: WHITE, type: 'pawn' });
  assert.equal(game.turn, WHITE);
});

test('AC2: a new game round-trips to a new game', () => {
  assert.deepEqual(deserializeGame(serializeGame(createGame())), createGame());
});

test('AC3: invalid strings throw and return no game', () => {
  const good = JSON.parse(serializeGame(createGame()));
  const withChange = (patch) => JSON.stringify({ ...good, ...patch });
  const without = (key) => {
    const copy = { ...good };
    delete copy[key];
    return JSON.stringify(copy);
  };
  const badRow = good.board.map((r) => r.slice());
  badRow[3] = badRow[3].slice(0, 7);
  const badPiece = good.board.map((r) => r.slice());
  badPiece[4][4] = { color: 'green', type: 'pawn' };
  const badType = good.board.map((r) => r.slice());
  badType[4][4] = { color: WHITE, type: 'dragon' };

  const cases = [
    '',
    'not json',
    '{',
    'null',
    '42',
    '"hello"',
    '[]',
    '{}',
    without('board'),
    without('turn'),
    without('selectedPiece'),
    withChange({ board: 'x' }),
    withChange({ board: good.board.slice(0, 7) }),
    withChange({ board: badRow }),
    withChange({ board: badPiece }),
    withChange({ board: badType }),
    withChange({ turn: 'red' }),
    withChange({ turn: null }),
    withChange({ selectedPiece: 'z9' }),
    withChange({ selectedPiece: 5 }),
    withChange({ selectedPiece: 'e4' }), // empty square
    withChange({ selectedPiece: 'e7' }), // opponent's piece
  ];
  for (const text of cases) {
    let result;
    assert.throws(() => { result = deserializeGame(text); }, Error, `should reject: ${text}`);
    assert.equal(result, undefined);
  }
  assert.throws(() => deserializeGame(undefined), Error);
  assert.throws(() => deserializeGame(null), Error);
});
