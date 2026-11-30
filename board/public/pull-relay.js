// docs/adr/2026-11-30-1200-a-sandboxed-page-relays-its-pull-to-the-sheet.md
// A page in a sheet's frame, whose touches the sheet can't see: pullRelay(doc, send) cancels a pull down that starts with
// the page at its top, as swipeToDismiss does for a pull on its own page, and sends {kickflip: 'pull', type, x, y}
// for the touch's start, moves and end, where x and y are the screen's, for the sheet (ui.js) to drag by.
(function () {
  const SLOP = 8;
  const TEXT_BOX = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  globalThis.pullRelay = (doc, send) => {
    let from = null;
    let pulling = false;
    const atTop = (el) => {
      for (; el; el = el.parentElement) if (el.scrollTop > 0) return false;
      return !(doc.scrollingElement.scrollTop > 0);
    };
    const post = (type, t) => send({ kickflip: 'pull', type, x: t?.screenX, y: t?.screenY });
    doc.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      from = e.touches.length === 1 && !e.target.closest(TEXT_BOX) && atTop(e.target) ? { x: t.screenX, y: t.screenY } : null;
      pulling = false;
      if (from) post('touchstart', t);
    }, { passive: true });
    doc.addEventListener('touchmove', (e) => {
      if (!from) return;
      const t = e.touches[0];
      const dy = t.screenY - from.y;
      if (!pulling && dy < -SLOP) { from = null; post('touchcancel'); return; }
      if (pulling || (dy > 0 && dy >= Math.abs(t.screenX - from.x))) { pulling = true; e.preventDefault(); }
      post('touchmove', t);
    }, { passive: false });
    for (const type of ['touchend', 'touchcancel']) {
      doc.addEventListener(type, () => { if (from) post(type); from = null; pulling = false; }, { passive: true });
    }
  };
})();
