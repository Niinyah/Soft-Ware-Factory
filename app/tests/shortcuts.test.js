import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, click, resetGame } from '../engine/board.js';
import { tabTitle } from '../engine/title.js';
import { WHITE } from '../engine/pieces.js';
import { isNewGameKey } from '../engine/shortcuts.js';

// What the UI does on keydown: if it is the new-game key, reset the game.
function pressKey(game, event) {
  if (isNewGameKey(event)) resetGame(game);
}

test('shortcut AC1: pressing "n" mid-game resets to the start position with White to move', () => {
  const game = createGame();
  click(game, 'e2');
  click(game, 'e4'); // white moves
  assert.equal(game.turn, 'black');
  pressKey(game, { key: 'n' });
  assert.deepEqual(game, createGame());
  assert.equal(game.turn, WHITE);
  assert.equal(tabTitle(game), 'White to move');
});

test('shortcut AC1: works after several moves, with Black to move or White to move', () => {
  const game = createGame();
  click(game, 'e2'); click(game, 'e4');
  click(game, 'd7'); click(game, 'd5');
  click(game, 'e4'); click(game, 'd5'); // capture
  pressKey(game, { key: 'n' });
  assert.deepEqual(game, createGame());
  assert.equal(tabTitle(game), 'White to move');
});

test('shortcut AC2: pressing "n" with a piece selected clears the selection and restores the start position', () => {
  const game = createGame();
  click(game, 'e2'); click(game, 'e4');
  assert.equal(click(game, 'e7'), 'selected');
  assert.equal(game.selected, 'e7');
  pressKey(game, { key: 'n' });
  assert.equal(game.selected, null);
  assert.deepEqual(game, createGame());
});

test('shortcut: "N" (Caps Lock or Shift) also starts a new game', () => {
  const game = createGame();
  click(game, 'e2'); click(game, 'e4');
  pressKey(game, { key: 'N', shiftKey: true });
  assert.deepEqual(game, createGame());
});

test('shortcut: other keys and n with Ctrl/Cmd/Alt do not reset', () => {
  for (const event of [
    { key: 'm' }, { key: 'r' }, { key: 'Escape' }, { key: 'Enter' },
    { key: 'n', ctrlKey: true }, { key: 'n', metaKey: true }, { key: 'n', altKey: true },
    { key: 'N', ctrlKey: true, shiftKey: true },
  ]) {
    assert.equal(isNewGameKey(event), false, JSON.stringify(event));
  }
  const game = createGame();
  click(game, 'e2'); click(game, 'e4');
  pressKey(game, { key: 'x' });
  assert.equal(game.turn, 'black');
});

test('resetGame keeps the same game object and gives it a fresh board', () => {
  const game = createGame();
  const oldBoard = game.board;
  click(game, 'e2'); click(game, 'e4');
  assert.equal(resetGame(game), game);
  assert.notEqual(game.board, oldBoard);
  // the reset board is independent of later games
  click(game, 'e2'); click(game, 'e4');
  assert.deepEqual(createGame().board[6][4], { color: WHITE, type: 'pawn' });
});
