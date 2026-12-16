import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, click } from '../engine/board.js';
import { tabTitle } from '../engine/title.js';

test('title AC1: a new game shows "White to move"', () => {
  assert.equal(tabTitle(createGame()), 'White to move');
});

test('title AC2: after a valid move by White the title is "Black to move"', () => {
  const game = createGame();
  click(game, 'e2');
  assert.equal(click(game, 'e4'), 'moved');
  assert.equal(tabTitle(game), 'Black to move');
});

test('title AC3: after a valid move by Black the title is "White to move"', () => {
  const game = createGame();
  click(game, 'e2');
  click(game, 'e4');
  click(game, 'e7');
  assert.equal(click(game, 'e5'), 'moved');
  assert.equal(tabTitle(game), 'White to move');
});

test('title: a rejected action leaves the title unchanged', () => {
  const game = createGame();
  const before = tabTitle(game);
  assert.equal(click(game, 'e7'), 'ignored'); // black piece on white's turn
  assert.equal(click(game, 'e4'), 'ignored'); // empty square, no selection
  assert.equal(tabTitle(game), before);
});
