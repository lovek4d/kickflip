// [A removed chip turns red with an undo, and is sent as it goes](../../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
// The chips of the open cards' rows (ui-card-links.js) the owner has removed and can still bring back. Each is red for
// UNDO_MS, its removal held in the outbox (app-outbox.js), then shrinks away and is sent; a tap on it before then drops
// the removal, which leaves no trace. The card closing, the page hiding or the owner leaving sends every one at once.
// Load it after app-threads.js and before app-cards.js, whose ADD_ROWS says what each row's removal sends.
globalThis.BoardView.part((B) => {
  const { $ } = B;
  const BoardUI = globalThis.BoardUI;
  const UNDO_MS = 3000;
  const TICK_MS = 100;
  const SHRINK_MS = 240;
  // A second tap this soon is the end of a double tap on the ×, so the chip stays removed.
  const DOUBLE_TAP_MS = 400;
  // How long past its own time a removal stays held in the outbox, for this page to send before another's load does.
  const GRACE_MS = 5000;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  // The removed chips, each {row, key, value, name, sendId, at, left, heldUntil, going, shrink}: at when it was removed,
  // left its ms still to go, going once it shrinks, shrink that animation.
  const chips = new Set();
  const find = (row, key, value) => [...chips].find((c) => c.row === row && c.key === key && c.value === value);
  // With reduced motion the ring steps once a second.
  const ringLeft = ({ left }) => (calm.matches ? Math.ceil(left / 1000) * 1000 : Math.max(left, 0)) / UNDO_MS;
  const buttonOf = ({ row, key, value }) => $(`button[data-chip-remove="${CSS.escape(value)}"][data-add-row="${row}"][data-key="${CSS.escape(key)}"]`);
  const say = (words) => { $('#chipSaid').textContent = words; };

  // A resting mouse or keyboard focus stops a chip's time; a touch, which leaves its hover behind, doesn't.
  let mouse = false;
  B.on(B.root, 'pointerover', (ev) => { mouse = ev.pointerType === 'mouse'; });
  const resting = (button) => (mouse && button.parentElement.matches(':hover')) || button.matches(':focus-visible');

  let ticked = 0;
  function tick() {
    const now = Date.now();
    const passed = now - ticked;
    ticked = now;
    for (const c of [...chips]) {
      if (c.going) continue;
      const button = buttonOf(c);
      if (!button || !resting(button)) c.left -= passed;
      else if (now + c.left + GRACE_MS > c.heldUntil + 1000) {
        c.heldUntil = now + c.left + GRACE_MS;
        B.holdOn(c.sendId, c.heldUntil);
      }
      if (c.left <= 0) shrink(c, button);
      else if (button) button.querySelector('.undo-ring .left').style.strokeDashoffset = BoardUI.ringOffset(ringLeft(c));
    }
    if (chips.size) B.later(TICK_MS, tick);
  }

  // Removes the chip of row row, on card key, holding tap, the {to, ...} app-cards.js ADD_ROWS gives its removal.
  function removeChip(row, key, value, { to, ...tap }) {
    const now = Date.now();
    const heldUntil = now + UNDO_MS + GRACE_MS;
    const { name } = buttonOf({ row, key, value }).parentElement.dataset;
    if (!chips.size) {
      ticked = now;
      B.later(TICK_MS, tick);
    }
    chips.add({ row, key, value, name, sendId: B.enqueue(to, { ...tap, heldUntil }), at: now, left: UNDO_MS, heldUntil, going: false, shrink: null });
    B.render();
    say(`Removed ${name}. Undo button. It goes 3 seconds after you move away.`);
  }

  function bringBack(c) {
    chips.delete(c);
    c.shrink?.cancel();
    B.dropHeld([c.sendId]);
    B.render();
    say(`Brought back ${c.name}.`);
  }
  // A tap on a red chip, its undo's Enter or Space included.
  function undoChip(chip) {
    const { addRow, key, chipRemove } = chip.querySelector('button').dataset;
    const c = find(addRow, key, chipRemove);
    if (Date.now() - c.at >= DOUBLE_TAP_MS) bringBack(c);
  }
  // Picking a red chip's own value in its row's search brings it back. → whether it did
  function repicked(row, key, value) {
    const c = find(row, key, value);
    if (c) bringBack(c);
    return Boolean(c);
  }

  function shrink(c, button) {
    if (calm.matches || !button) { send([c]); return; }
    const chip = button.parentElement;
    const { width } = chip.getBoundingClientRect();
    c.going = true;
    B.render();
    c.shrink = chip.animate([{ width: `${width}px`, opacity: 1 }, { width: '0px', opacity: 0, paddingLeft: 0, paddingRight: 0, borderWidth: 0 }], { duration: SHRINK_MS, easing: 'ease-in', fill: 'forwards' });
    // On a timer, since a page that draws no frames never finishes an animation. One brought back meanwhile isn't sent.
    B.later(SHRINK_MS, () => send([c]));
  }

  // What takes the focus of a chip that goes with it: the next × in its row, else the one before, else its add chip.
  function nextFocus(button) {
    const row = button.closest('dd');
    const buttons = [...row.querySelectorAll('button[data-chip-remove]')];
    const at = buttons.indexOf(button);
    return buttons[at + 1] || buttons[at - 1] || row.querySelector('button[data-add-open]');
  }
  // One the board has taken off meanwhile, from another device, has nothing left to send.
  function send(list, { atOnce = false } = {}) {
    const going = list.filter((c) => chips.delete(c));
    if (!going.length) return;
    const focused = going.map(buttonOf).find((b) => b && b === document.activeElement);
    const focus = focused && nextFocus(focused);
    const [on, off] = [true, false].map((want) => going.filter((c) => B.chipOn(c.row, c.key, c.value) === want));
    if (off.length) B.dropHeld(off.map((c) => c.sendId));
    if (!atOnce) for (const c of on) B.pinCard(c.key);
    B.sendHeld(on.map((c) => c.sendId), { atOnce });
    B.render();
    focus?.focus({ preventScroll: true });
  }
  const sendChips = (key) => send([...chips].filter((c) => c.key === key), { atOnce: true });
  // Runs as the page hides or goes, and as the board unmounts while its sends still go out (app.js keep).
  B.keep(() => { send([...chips], { atOnce: true }); return {}; });

  // A red chip as its row draws it, {left, going}, or null.
  function heldChip(row, key, value) {
    const c = find(row, key, value);
    return c ? { left: ringLeft(c), going: c.going } : null;
  }
  // Card it without its red chips, so its rows' searches offer them again.
  const withoutHeld = (it) => {
    const ids = [...chips].map((c) => c.sendId);
    return BoardUI.tapped([it], B.outbox.outbox().filter((m) => ids.includes(m.sendId)).map(({ heldUntil, ...m }) => m))[0];
  };

  Object.assign(B, { removeChip, undoChip, repicked, sendChips, heldChip, withoutHeld });
});
