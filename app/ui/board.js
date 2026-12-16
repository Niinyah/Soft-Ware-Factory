// Renders the game and forwards clicks to the engine.
import { createGame, click, squareName, resetGame } from '../engine/board.js';
import { isNewGameKey } from '../engine/shortcuts.js';
import { SYMBOLS } from '../engine/pieces.js';
import { tabTitle } from '../engine/title.js';
import { serializeGame, deserializeGame, SAVE_KEY } from '../engine/save.js';

const game = createGame();
const boardEl = document.getElementById('board');
const turnEl = document.getElementById('turn');

function render() {
  boardEl.replaceChildren();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const name = squareName(row, col);
      const piece = game.board[row][col];
      const sq = document.createElement('button');
      sq.type = 'button';
      sq.className = 'square ' + ((row + col) % 2 === 0 ? 'light' : 'dark');
      if (game.selected === name) sq.classList.add('selected');
      sq.dataset.square = name;
      sq.setAttribute('aria-label', piece ? `${name} ${piece.color} ${piece.type}` : name);
      if (piece) {
        sq.textContent = SYMBOLS[piece.color][piece.type];
        sq.classList.add(piece.color);
      }
      boardEl.appendChild(sq);
    }
  }
  turnEl.textContent = `${game.turn === 'white' ? 'White' : 'Black'} to move`;
  turnEl.dataset.turn = game.turn;
  document.title = tabTitle(game);
}

boardEl.addEventListener('click', (e) => {
  const sq = e.target.closest('.square');
  if (!sq) return;
  click(game, sq.dataset.square);
  render();
});

const messageEl = document.getElementById('message');

document.getElementById('save').addEventListener('click', () => {
  try {
    localStorage.setItem(SAVE_KEY, serializeGame(game));
    messageEl.textContent = 'Game saved.';
  } catch (err) {
    messageEl.textContent = `Could not save: ${err.message}`;
  }
});

document.getElementById('load').addEventListener('click', () => {
  let text;
  try {
    text = localStorage.getItem(SAVE_KEY);
  } catch (err) {
    messageEl.textContent = `Could not load: ${err.message}`;
    return;
  }
  if (text === null) {
    messageEl.textContent = 'No saved game.';
    return;
  }
  try {
    const loaded = deserializeGame(text);
    game.board = loaded.board;
    game.turn = loaded.turn;
    game.selected = loaded.selected;
    messageEl.textContent = 'Game loaded.';
    render();
  } catch (err) {
    messageEl.textContent = `Could not load: ${err.message}`;
  }
});

// Keyboard shortcut: 'n' / 'N' starts a new game.
document.addEventListener('keydown', (e) => {
  if (!isNewGameKey(e)) return;
  resetGame(game);
  render();
});

render();
