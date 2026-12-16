// Renders the game and forwards clicks to the engine.
import { createGame, click, squareName } from '../engine/board.js';
import { SYMBOLS } from '../engine/pieces.js';
import { tabTitle } from '../engine/title.js';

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

render();
