// Keyboard shortcuts. Pure logic, no DOM: takes a plain object shaped like a
// KeyboardEvent ({ key, ctrlKey, metaKey, altKey }).

// Single key that starts a new game. Both cases count, so it works with
// Caps Lock (or Shift) on.
export const NEW_GAME_KEYS = ['n', 'N'];

// True if the key event should start a new game: 'n' or 'N' with no
// Ctrl, Meta (Cmd) or Alt modifier. Shift is allowed, since it only changes
// the case of the letter.
export function isNewGameKey(event) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey) return false;
  return NEW_GAME_KEYS.includes(event.key);
}
