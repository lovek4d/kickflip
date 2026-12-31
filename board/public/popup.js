// Popup: every popup on the board and the hub opens through here
// (docs/adr/2026-11-18-0300-every-popup-opens-through-one-seam.md): a card's menu, the board menu, Main's failed-pull reason and the skill menu. Its owner draws it and says when it opens;
// Popup.open(el, anchor, {opener, align, over, least, most, onClose}) shows it beside anchor, opener being the button or
// box that opened it (the anchor unless given), Popup.close(el) hides it, and
// Popup.cover() closes whichever is open, calling its onClose, for what covers the page from below the top layer.
// - It shows as a manual popover, in the browser's top layer, so it draws above every sheet and modal open under it
//   with no z-index.
// - It sits under its anchor, or above it when it doesn't fit below and there is more room above. Its left edge lines
//   up with the anchor's, or with align 'end' its right edge. Then it is kept inside the visible screen
//   (window.visualViewport, less an 8px margin or the safe-area inset, whichever is larger) on both axes, its
//   max-height the room it has, scrolling past it. With over it is above its anchor, its foot on it however tall it is,
//   unless the room above is under least px and there is more below; most is the tallest it gets, in px.
// - It places again on a resize of the window, the visual viewport or the body's box, a scroll of the page, of anything
//   in it or of the visual viewport, and any change to the page's elements while it is open. An owner whose anchor can
//   move otherwise opens it again as it moves.
// - A press outside it and its opener closes it as the pointer lands, so also at the start of a scroll, and the press
//   goes on to what it hit. So do a click from the keyboard, a press in a frame, which this page hears only as the focus
//   moving into the frame, Escape, and its anchor leaving the page. The Escape is the popup's alone: it doesn't reach a
//   sheet under it. Each then calls the owner's onClose(escaped), which draws the page without it.
// One popup is open at a time: opening another closes the first without its onClose. An owner redrawing the popup
// opens the new element again; once the open element has left the page, the popup is closed.
(function () {
  const GAP = 4;
  let open = null;

  // The room the popup may use: the visual viewport in client rects' measure, less each side's margin, and at, that
  // viewport's corner there. .popup's scroll-margin is max(8px, that side's safe-area inset) (base.css), which reads back
  // here in px.
  function screenBox(el) {
    const s = getComputedStyle(el);
    const { width } = visualViewport;
    const height = globalThis.BoardUI.viewHeight(window);
    const at = globalThis.BoardUI.viewCorner(window);
    return {
      at,
      left: at.left + parseFloat(s.scrollMarginLeft),
      right: at.left + width - parseFloat(s.scrollMarginRight),
      top: at.top + parseFloat(s.scrollMarginTop),
      bottom: at.top + height - parseFloat(s.scrollMarginBottom),
    };
  }
  function place() {
    const { el, anchor, align, over, least, most } = open;
    const box = screenBox(el);
    const scrolled = el.scrollTop;
    el.style.maxHeight = 'none';
    el.style.maxWidth = `${box.right - box.left}px`;
    const a = anchor.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const below = box.bottom - a.bottom - GAP;
    const above = a.top - GAP - box.top;
    const down = over ? above < least && below > above : height <= below || below >= above;
    const shown = Math.min(height, most, box.bottom - box.top, Math.max(down ? below : above, 0));
    el.style.maxHeight = `${shown}px`;
    // Measured whole, the element had nothing to scroll and lost its place.
    el.scrollTop = scrolled;
    const top = down ? a.bottom + GAP : a.top - GAP - shown;
    const left = align === 'end' ? a.right - width : a.left;
    // A fixed box is placed from the layout viewport, which an iPhone's rectangles put above the view it has slid.
    el.style.top = `${Math.max(box.top, Math.min(top, box.bottom - shown)) + visualViewport.offsetTop - box.at.top}px`;
    el.style.left = `${Math.max(box.left, Math.min(left, box.right - width)) + visualViewport.offsetLeft - box.at.left}px`;
  }

  // The page changed: a popup whose element left closed with its owner's redraw; one whose anchor left closes.
  function changed() {
    if (!open.el.isConnected) stop();
    else if (!open.anchor.isConnected) dismiss(false);
    else place();
  }
  // A press is heard as it lands, so one that turns into a scroll, which ends in no click, closes the popup too. A click
  // with no pointer behind it, the keyboard's, is heard as well.
  function onPress(ev) {
    if (!open.el.contains(ev.target) && !open.opener.contains(ev.target)) dismiss(false);
  }
  function onBlur() {
    if (document.activeElement?.tagName === 'IFRAME') dismiss(false);
  }
  function onScroll(ev) {
    if (!open.el.contains(ev.target)) place();
  }
  function onKey(ev) {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    dismiss(true);
  }
  const listeners = () => [[window, 'resize', place], [window, 'blur', onBlur], [visualViewport, 'resize', place],
    [visualViewport, 'scroll', place], [document, 'scroll', onScroll, true], [document, 'pointerdown', onPress, true],
    [document, 'click', onPress, true], [document, 'keydown', onKey, true]];

  function stop() {
    for (const [target, type, fn, capture] of listeners()) target.removeEventListener(type, fn, capture);
    open.observer.disconnect();
    open.sizes.disconnect();
    if (open.el.isConnected) open.el.hidePopover();
    open = null;
  }
  // Closed by the seam: the owner hears it, and whether it was Escape, after which an owner may focus its button again.
  function dismiss(escaped) {
    const { onClose } = open;
    stop();
    onClose?.(escaped);
  }

  // Shows el beside anchor, or places it again when it is the one open (a repaint of the same element).
  function show(el, anchor, { opener = anchor, align = 'start', over = false, least = 0, most = Infinity, onClose = null } = {}) {
    if (open && open.el !== el) stop();
    // An owner's in-place redraw (ui.js setHTML) patches the open element back to its markup, dropping the class and
    // the popover attribute, so each call sets them again and shows the element if it no longer is.
    // Without its popover attribute an element is no popover and not open.
    const kept = open?.el === el && el.getAttribute('popover') === 'manual';
    el.classList.add('popup');
    el.setAttribute('popover', 'manual');
    if (!kept) el.showPopover();
    if (!open) {
      const observer = new MutationObserver(changed);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      // The body's box changes as something beside it moves the page, on every frame of a slide.
      const sizes = new ResizeObserver(() => place());
      sizes.observe(document.body);
      open = { el, observer, sizes };
      for (const [target, type, fn, capture] of listeners()) target.addEventListener(type, fn, capture);
    }
    Object.assign(open, { anchor, opener, align, over, least, most, onClose });
    place();
  }
  // The owner closes el itself: its onClose isn't called.
  function close(el) {
    if (open?.el === el) stop();
  }

  // Something is about to cover the page: whatever popup is open closes, and its owner hears it, as at a press outside.
  function cover() {
    if (open) dismiss(false);
  }

  globalThis.Popup = { open: show, close, cover };
})();
