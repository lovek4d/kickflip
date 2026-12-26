// Whether the owner is moving by keyboard, which alone shows a focus outline: the browser's own :focus-visible guesses
// when code moves the focus, and after a tap it can guess wrong. <html data-pointer> says they are not, and base.css then
// hides the outlines. A Tab or an arrow key takes it off, as does a board shortcut that moves the focus
// (KeyboardFocus.on), and any press puts it back. A page without this script keeps the browser's outlines.
// docs/adr/2026-12-26-1305-a-focus-outline-shows-only-while-moving-by-keyboard.md
(function () {
  const root = document.documentElement;
  const moving = (byKeyboard) => root.toggleAttribute('data-pointer', !byKeyboard);
  const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  // Where an arrow moves a caret or a value, not the focus.
  const TEXT_BOX = 'textarea, select, input:not([type="radio"], [type="checkbox"]), [contenteditable]:not([contenteditable="false"])';
  // Capturing, so no handler that stops the event hides it from here.
  addEventListener('keydown', (ev) => { if (ev.key === 'Tab' || (ARROWS.has(ev.key) && !(/** @type {Element} */ (ev.target)).closest?.(TEXT_BOX))) moving(true); }, true);
  // The Tab that moves the focus into a frame is pressed outside it, and only let go in it.
  addEventListener('keyup', (ev) => { if (ev.key === 'Tab') moving(true); }, true);
  addEventListener('pointerdown', () => moving(false), true);
  moving(false);
  globalThis.KeyboardFocus = { on: () => moving(true) };
})();
