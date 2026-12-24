// Tracks whether the last input was the keyboard, so closing a sheet only puts focus (and its ring) back for keyboard users.
let lastInputWasKeyboard = false;

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (lastInputWasKeyboard = true), true);
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) {
    window.addEventListener(type, () => (lastInputWasKeyboard = false), true);
  }
}

/** Gives focus back to `element` after a dialog closes, but only after keyboard use. */
export function restoreFocus(element: HTMLElement | null | undefined): void {
  if (!element || !element.isConnected || !lastInputWasKeyboard) return;
  element.focus({ preventScroll: true });
}
