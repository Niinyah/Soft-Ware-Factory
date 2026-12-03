<!-- Example of a refined task. Rough input in Ideas was:
"castling, en passant and promotion" -->

<!-- spec:start v1 -->
## Task: Add special moves: castling, en passant and promotion

**Size:** M

### Goal
The chess rules engine accepts castling, en passant and pawn promotion as legal moves and applies them correctly to the board.

### Why
Without special moves the game cannot be played to standard rules, and the computer opponents (later tasks) depend on a complete move generator.

### Depends on
#4 (basic move rules, check, checkmate, stalemate)

### Context
- Relevant paths: `app/engine/moves.py`, `app/engine/board.py`, `app/tests/`
- Existing behaviour to keep: all current legal-move, check and mate detection; existing tests must still pass.

### In scope
- Castling, kingside and queenside, for both colours
- En passant capture
- Promotion to queen, rook, bishop or knight
- Board state needed for these (castling rights, en passant target square)

### Out of scope
- UI for choosing the promotion piece (engine takes the piece as a parameter; UI is a separate task)
- Draw rules (threefold repetition, 50-move rule)
- Any change to the computer opponent

### Constraints
- Python, standard library only
- Do not change the public signature of `Board.make_move` except by adding an optional `promotion` parameter

### Acceptance criteria
1. Given king and rook unmoved, squares between empty and not attacked, and king not in check, when castling is requested, then king and rook end on the correct squares.
2. Given the king or that rook has moved earlier, when castling is requested, then the move is rejected.
3. Given the king is in check or passes through an attacked square, when castling is requested, then the move is rejected.
4. Given a pawn has just moved two squares and lands next to an enemy pawn, when the enemy pawn captures en passant on the next move, then the captured pawn is removed.
5. Given the same position one move later, when en passant is attempted, then it is rejected.
6. Given a pawn reaches the last rank with `promotion="N"`, then it is replaced by a knight of the same colour.
7. Given a pawn reaches the last rank without a promotion piece, then the move is rejected.

### Tests
- Write tests for: 1–7
- Run with: `python -m pytest app/tests`
- Manual check for: none

### Assumptions
- Promotion piece is passed as a letter (Q, R, B, N).
- Castling is requested as a king move of two squares, not as a separate command.

### Open questions
- none

### Definition of done (fixed — same for every task)
- Work only on branch `issue-<N>`; never commit to main.
- All acceptance criteria met; all tests (new and existing) pass.
- Existing tests and `.github/` unchanged unless this spec says otherwise.
- If anything above is unclear during the build: ask, do not guess.
- End the run with exactly one JSON line:
  `{"status":"done|question|stuck","summary":"...","question":"...or null"}`
<!-- spec:end -->
