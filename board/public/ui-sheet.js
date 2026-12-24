// The one shared sheet every modal is: the sheet stack (openSheet, closeSheet, pushPage), its one Escape, its backdrop
// and strip taps, its focus, its swipe to dismiss, and sheetHead, the header every sheet draws. Load it right after
// ui.js; it adds to BoardUI. The lightbox and BoardDialogs' confirm card are the only dialogs outside it
// (docs/adr/2026-12-16-1227-every-modal-is-the-one-shared-sheet.md).
(function () {
  // Whether a click dismisses a modal: it landed on the backdrop element and the press that made it began there too, so a
  // drag that starts inside (selecting text) and ends on the backdrop leaves the modal open.
  let pressedOn = null;
  if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => { pressedOn = e.target; }, true);
  const onBackdrop = (ev, backdrop) => ev.target === backdrop && pressedOn === backdrop;
  // Whether a click's point is outside the modal's own box. A bottom sheet is its own backdrop target, so a tap on its
  // padding reads as a backdrop click; only the dim area around the box counts as one.
  const outsideBox = (ev, box) => { const r = box.getBoundingClientRect(); return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom; };

  // A sheet's header: its title, an h2 the dialog's aria-labelledby names by id, and the ghost ✕ that closes it, which
  // close's attributes (an id or a data- hook) let its sheet find. title is HTML, escaped by the caller. focus: the title
  // takes the focus as the sheet opens (focusIn), for a sheet whose first field would bring up a phone's keyboard.
  // sub: a muted line under the title (the settings modals' owner of the setting). label: the ✕'s accessible name.
  // back: the attributes of a ghost ‹ before the title, for a page opened from another sheet that its ✕ closes too;
  // backLabel: its accessible name.
  const sheetHead = ({ id, title, sub, close, label = 'Close', back = '', backLabel = 'Back', focus = false }) => {
    const h2 = `<h2 id="${id}"${focus ? ' tabindex="-1" autofocus' : ''}>${title}</h2>`;
    return `<div class="sheet-head">${back ? `<button type="button" class="ghost" ${back} aria-label="${backLabel}">‹</button>` : ''}${sub === undefined ? h2 : `<div>${h2}<p class="muted small">${sub}</p></div>`}`
      + `<button type="button" class="ghost" ${close} aria-label="${label}">✕</button></div>`;
  };

  // docs/adr/2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md
  // docs/adr/2026-11-24-0300-a-sheet-stacks-only-from-a-tap-inside-another.md
  // The sheet stack. Every sheet opens through openSheet and closes through closeSheet or its own close(). One opened
  // from a tap inside a sheet of the stack stacks on the top one, and the ones beneath stay open where they were, each
  // showing as a peek strip above the top one; a tap on a strip closes the sheets above it. One opened any other way (a
  // tap on the board, a card's button, a link) replaces the stack: the open sheets close as Escape closes them. A sheet
  // reopened from inside the stack while lower in it moves to the top, the ones above it staying open beneath.
  // An auto-open (a push, or the link the page loaded with: opening('auto', fn)) stacks on top while the stack is
  // anchored, any sheet or page in it opened by hand, and else replaces it. Each layer keeps its own flag.
  // A sheet that shows pages (the reader) stacks a page on itself with pushPage: a layer of its own, the sheet on top,
  // which popPage or the sheet closing takes off, the sheet showing its page beneath and going back under any sheet
  // stacked on it before.
  // No layer reads or writes the browser's history or the address: Back leaves the board as from any page. A layer that
  // closes, however it closes, gives the layer beneath, back on top, a sheet-return event.
  // layers: bottom first, a sheet's own {sheet, modal, auto, shut}, shut its close listener while in the stack, and each
  // page it stacked {sheet, page: true, auto}.
  const layers = [];
  const isTopSheet = (sheet) => layers.at(-1)?.sheet === sheet;
  // The open sheets, bottom first, each once.
  const openSheets = () => layers.map((l) => l.sheet).filter((sheet, i, all) => sheet.open && all.indexOf(sheet) === i);
  // Whether the owner opened a sheet or a page in the stack, so an auto-open can't take its place.
  const anchored = () => layers.some((l) => !l.auto);
  // How the openSheet and pushPage calls under way came, set by opening: 'auto' for an auto-open, 'stack' for sheets
  // opened again in the order they stood (a board mounting again), else null.
  let how = null;
  function opening(as, fn) {
    const was = how;
    how = as;
    try { return fn(); } finally { how = was; }
  }
  // Whether the pane beside the lanes shows: from 900px, unless the owner collapsed it (col-resize.js). Without it the
  // reader family opens as on a phone, modal, none by itself.
  const paneShows = () => globalThis.matchMedia('(min-width: 900px)').matches && !document.documentElement.classList.contains('pane-collapsed');
  // The pane collapsed or came back: the reader family's open sheets show again modal or not, as they would open now,
  // their stack kept. One that opened by itself closes as the pane goes.
  function refitPane() {
    const modal = !paneShows();
    if (modal) for (const l of layers.filter((x) => !x.page && x.auto && x.sheet.matches('.reader-sheet'))) dismiss(l.sheet);
    for (const l of layers) if (!l.page && l.sheet.matches('.reader-sheet')) l.modal = modal;
    shown = [];
    restack();
  }
  // The sheet the owner's last click landed in, else null; a page framed in a sheet reports its own taps (tappedIn).
  let tapped = null;
  const tappedIn = (sheet) => { tapped = sheet; };
  // Whether a sheet opened now stacks on the top one: auto, while the stack is anchored; by hand, from a tap inside it.
  function opensOver({ auto = false } = {}) {
    if (!layers.length) return false;
    if (how === 'stack') return true;
    return auto || how === 'auto' ? anchored() : layers.some((l) => l.sheet === tapped);
  }
  // The stacked sheets as they show, bottom first, and those showing again in their place (restack), whose close is
  // no leaving.
  let shown = [];
  const moving = new Set();
  // A sheet out of the stack loses its strip once it has closed.
  const unstrip = (sheet) => {
    sheet.removeAttribute('data-under');
    sheet.removeAttribute('data-over');
    sheet.style.removeProperty('--depth');
    sheet.style.removeProperty('--below');
  };
  // Each sheet shows at its topmost layer: from the first one out of that order, each shows again, in order, its
  // scroll kept. A non-modal sheet stacks by its --layer (sheets.css .reader-sheet). Each one beneath the top is a peek
  // strip (data-under, --depth its count from the top), and each one over another stands below the strips (data-over,
  // --below the count beneath it). Each modal one's backdrop dims what is beneath it.
  function restack() {
    const order = layers.map((l) => l.sheet).filter((sheet, i, all) => all.lastIndexOf(sheet) === i);
    for (const sheet of shown) {
      if (order.includes(sheet)) continue;
      if (sheet.classList.contains('closing')) sheet.addEventListener('close', () => { if (!layers.some((l) => l.sheet === sheet)) unstrip(sheet); }, { once: true });
      else unstrip(sheet);
    }
    shown = shown.filter((sheet) => order.includes(sheet));
    let kept = -1;
    let from = order.length;
    for (const [i, sheet] of order.entries()) {
      const at = shown.indexOf(sheet);
      if (at <= kept || !sheet.open) { from = i; break; }
      kept = at;
    }
    for (const sheet of order.slice(from)) {
      const scrolled = [sheet, ...sheet.querySelectorAll('*')].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop]);
      if (sheet.open) { moving.add(sheet); sheet.close(); moving.delete(sheet); }
      if (layers.find((l) => l.sheet === sheet && !l.page).modal) sheet.showModal(); else sheet.show();
      for (const [el, top] of scrolled) el.scrollTop = top;
    }
    // A centred modal on top of the pane's sheets lies over the pane without joining its strips: the sheets beneath it
    // count as if it were not there. Over another centred modal, or with a sheet over it, it stacks like any sheet.
    const centred = (sheet) => layers.some((l) => l.sheet === sheet && l.centred);
    const overPane = (sheet, i) => i === order.length - 1 && centred(sheet) && !order.slice(0, i).some(centred);
    const strips = order.filter((sheet, i) => !overPane(sheet, i));
    order.forEach((sheet, i) => {
      const at = strips.indexOf(sheet);
      const depth = at < 0 ? 0 : strips.length - 1 - at;
      sheet.style.setProperty('--layer', String(i));
      sheet.toggleAttribute('data-under', depth > 0);
      sheet.toggleAttribute('data-over', at > 0);
      sheet.style.setProperty('--depth', String(depth));
      sheet.style.setProperty('--below', String(Math.max(at, 0)));
    });
    shown = order;
    focusTop();
  }
  // A dialog takes the keyboard focus when it opens, modal or not: its autofocus field, else its heading, else the dialog
  // itself, so the keys go to it. Focus already inside it stays. Nothing scrolls.
  function focusIn(box) {
    if (!box.open || box.contains(document.activeElement)) return;
    const field = box.querySelector('[autofocus]');
    const into = field || box.querySelector('h1, h2') || box;
    if (!field) into.tabIndex = -1;
    into.focus({ preventScroll: true });
  }
  // The top sheet holds the focus (focusIn).
  function focusTop() {
    const top = layers.at(-1)?.sheet;
    if (top) focusIn(top);
  }
  // A shortcut's key puts the focus on the board's lanes, the left pane, before it acts, wherever the focus was; a page
  // with no lanes leaves it. Open sheets stay open.
  function focusLeftPane(root = document) {
    const lanes = root.querySelector('#lanes');
    if (!lanes) return;
    lanes.tabIndex = -1;
    lanes.focus({ preventScroll: true });
  }
  // The top sheet closes as Escape closes it: by its own cancel, which every sheet's own close path answers, else
  // through closeSheet. → whether the stack lost a layer; a sheet that asks first may stay.
  function shutTop() {
    const count = layers.length;
    const top = layers.at(-1).sheet;
    if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) closeSheet(top);
    return layers.length < count;
  }
  // The sheets over sheet's topmost layer close, top first; with sheet null, every one.
  function closeDownTo(sheet) {
    while (layers.length && !isTopSheet(sheet) && shutTop());
  }
  // A sheet beneath the top leaves the stack by its own cancel, as often as its pages take.
  function dismiss(sheet) {
    while (layers.some((l) => l.sheet === sheet)) {
      const count = layers.length;
      if (sheet.dispatchEvent(new Event('cancel', { cancelable: true }))) closeSheet(sheet);
      if (layers.length === count) return;
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('pane-collapse', refitPane);
    // The one Escape for the stack: it closes the top sheet. A dialog outside the stack (a confirm above it) or an open
    // popup has its own, as has a field in a sheet marked data-own-escape (an open card's add search, app-cards.js); focus
    // left in a lower sheet still closes the top.
    document.addEventListener('keydown', (ev) => {
      const top = layers.at(-1)?.sheet;
      if (ev.key !== 'Escape' || !top?.open || ev.target?.closest?.('[data-own-escape]')) return;
      const dialog = ev.target?.closest?.('dialog');
      if (dialog && !layers.some((l) => l.sheet === dialog)) return;
      if (document.querySelector(':popover-open')) return;
      ev.preventDefault();
      shutTop();
    }, true);
    // A click in the stack outside the top sheet's box, on a sheet beneath (its strip), closes the sheets above that
    // one; any other click is where the next sheet opens from.
    document.addEventListener('click', (ev) => {
      const inStack = layers.findLast((l) => l.sheet.contains(ev.target))?.sheet ?? null;
      const strip = inStack && outsideBox(ev, layers.at(-1).sheet) && !document.querySelector(':popover-open')
        && openSheets().slice(0, -1).reverse().find((sheet) => !outsideBox(ev, sheet));
      if (strip) {
        ev.preventDefault();
        ev.stopPropagation();
        closeDownTo(strip);
        return;
      }
      tapped = inStack;
    }, true);
  }
  // The layer at, out of the stack.
  function unstack(at) {
    const [layer] = layers.splice(at, 1);
    if (layer.shut) layer.sheet.removeEventListener('close', layer.shut);
    return layer;
  }
  // The top sheet after the stack changed, told when it is another than before.
  function returnTo(was) {
    const top = layers.at(-1)?.sheet;
    if (top && top !== was) top.dispatchEvent(new Event('sheet-return'));
  }
  // The sheet and its pages out of the stack, with any sheet the page swapped away meanwhile (a view's swap removes its
  // sheets while the one closing over them plays out): restack can't show a sheet that is no longer in the page.
  function leaveLayer(sheet) {
    if (!layers.some((l) => l.sheet === sheet)) return;
    const was = layers.at(-1).sheet;
    for (let at = layers.length - 1; at >= 0; at--) if (layers[at].sheet === sheet || layers[at].sheet.isConnected === false) unstack(at);
    restack();
    returnTo(was);
  }
  // A page the sheet shows over the one it showed: a layer of its own, the sheet on top.
  function pushPage(sheet, { auto = false } = {}) {
    layers.push({ sheet, page: true, auto: auto || how === 'auto' });
    restack();
  }
  // The sheet's top page out of the stack; the sheet shows the page beneath (its caller's part).
  function popPage(sheet) {
    const was = layers.at(-1).sheet;
    unstack(layers.findLastIndex((l) => l.sheet === sheet && l.page));
    restack();
    returnTo(was);
  }

  // A sheet closes by playing its entry backwards (sheets.css .closing): 180 ms, then it closes and done runs. Reduced
  // motion closes at once. It leaves the stack as the close starts. cutClose ends one in progress so the sheet can open
  // again.
  // later is a view's own timer (B.later), which an unmount clears; a sheet outside a view's mount takes setTimeout.
  function closeSheet(sheet, later = (ms, fn) => setTimeout(fn, ms), done = () => {}) {
    if (!sheet.open || sheet.classList.contains('closing')) return;
    leaveLayer(sheet);
    if (globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches) { sheet.close(); done(); return; }
    sheet.classList.add('closing');
    later(180, () => {
      if (!sheet.classList.contains('closing')) return;
      sheet.classList.remove('closing');
      sheet.close();
      done();
    });
  }
  // The one way a sheet opens. Stacking (opensOver), one that isn't open yet shows (modal unless said otherwise) on top
  // of every open sheet, with its body and every scroller inside it at the top, and one already in the stack moves to
  // the top, the sheets above it staying open beneath it. Replacing, every other sheet closes and the sheet's own pages go: one already
  // open stays as it is, any other opens alone. One on its way out is left as it is.
  // auto: an auto-open, as within opening('auto'). A sheet opened again by hand is the owner's from then on.
  // centred: a modal centred on the page from 900px up (sheets.css), over the pane rather than in it: there it opens over
  // the sheets as they are, with no strip for them; on a phone it is a sheet like any other.
  function openSheet(sheet, { modal = true, auto = false, centred = false } = {}) {
    auto ||= how === 'auto';
    centred &&= globalThis.matchMedia('(min-width: 900px)').matches;
    // A sheet taken off the page just now is in the stack until its close event, and can't show again.
    for (let at = layers.length - 1; at >= 0; at--) if (layers[at].sheet.isConnected === false) unstack(at);
    const over = opensOver({ auto }) || (centred && layers.length > 0);
    const own = () => layers.find((l) => l.sheet === sheet && !l.page);
    if (sheet.open && !own()) return;
    if (!over) {
      closeDownTo(own() ? sheet : null);
      for (const other of openSheets()) if (other !== sheet) dismiss(other);
      for (let at = layers.length - 1; at >= 0; at--) if (layers[at].sheet === sheet && layers[at].page) unstack(at);
    }
    if (own()) {
      if (over) raise(sheet);
      else closeDownTo(sheet);
      own().auto &&= auto;
      restack();
      return;
    }
    // A sheet shut by its own close(), a swipe or a view's unmount, leaves the stack too; one shown again since stays.
    const layer = { sheet, modal, auto, centred, shut: () => { if (!sheet.open && !moving.has(sheet)) leaveLayer(sheet); } };
    sheet.addEventListener('close', layer.shut);
    layers.push(layer);
    restack();
    for (const el of [sheet, ...sheet.querySelectorAll('*')]) if (el.scrollTop) el.scrollTop = 0;
  }
  // The sheet and its pages move to the top of the stack in their order; the sheets above it stay open beneath.
  function raise(sheet) {
    const moved = layers.filter((l) => l.sheet === sheet);
    for (const layer of moved) layers.splice(layers.indexOf(layer), 1);
    layers.push(...moved);
  }
  function cutClose(sheet) {
    if (!sheet.classList.contains('closing')) return;
    sheet.classList.remove('closing');
    sheet.close();
  }

  // A sheet made for one showing (Host load, a failed start, the shortcuts, New board, Change branch, a choice): a
  // <dialog class="sheet …"> with id, labelled by its title's id and holding html, its header drawn by sheetHead. It goes
  // on the page, drags to dismiss and opens through openSheet (centred as there). Once it has closed for good it leaves
  // the page, the focus goes back to what had it, and closed runs; a close that restack shows again in its place is no
  // leaving. Its own controls close it through closeSheet. → the dialog
  function makeSheet({ id = '', className = '', labelledBy, html, centred = false, closed = () => {} }) {
    const previous = document.activeElement;
    const el = document.createElement('dialog');
    if (id) el.setAttribute('id', id);
    el.setAttribute('class', `sheet ${className}`.trim());
    el.setAttribute('aria-labelledby', labelledBy);
    el.innerHTML = html;
    el.addEventListener('close', () => {
      if (el.open) return;
      el.remove();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      closed();
    });
    document.body.appendChild(el);
    swipeToDismiss(el);
    openSheet(el, { centred });
    return el;
  }

  // Swiping a sheet down drags it to dismiss (docs/adr/2026-11-14-1700-swiping-a-sheet-down-drags-it-to-dismiss.md).
  // A release past a third of the sheet's height, or a flick, counts as Escape: the sheet's own cancel handler runs.
  const SWIPE = { share: 0.3, flick: 0.6, minFlick: 24, slop: 8 };
  const swipeVerdict = (dy, height, ms) => (dy > height * SWIPE.share || (dy > SWIPE.minFlick && dy / Math.max(ms, 1) > SWIPE.flick) ? 'dismiss' : 'back');
  // A finger on one of these never drags the sheet: a text box, or a popup drawn over the sheet, which scrolls itself.
  const SWIPE_NEVER = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .popup';
  // A drag may start on the sheet's header, or anywhere once every scroller between the finger and the sheet is at its top.
  const swipeMayStart = (target, sheet) => {
    if (target.closest('.sheet-head')) return true;
    if (target.closest(SWIPE_NEVER)) return false;
    // A finger in a same-origin frame walks up the frame's page, then on from the frame element in the sheet.
    for (let el = target; el && el !== sheet.parentElement; el = el.parentElement || el.ownerDocument?.defaultView?.frameElement) if (el.scrollTop > 0) return false;
    // The board behind the sheet scrolls on its own: only a frame's page, a document other than the sheet's, counts.
    if (target.ownerDocument !== sheet.ownerDocument && target.ownerDocument?.scrollingElement?.scrollTop > 0) return false;
    return true;
  };
  // Whether a scroller between the finger and the sheet has room to scroll the way a move of (dx, dy) pulls it: a finger
  // moving down shows what is above, so it needs scrollTop; across, scrollLeft. A frame's page counts as a scroller.
  const scrollsWith = (target, sheet, dx, dy) => {
    const across = Math.abs(dx) > Math.abs(dy);
    const delta = across ? dx : dy;
    for (let el = target; el && el !== sheet.parentElement; el = el.parentElement || el.ownerDocument?.defaultView?.frameElement) {
      const root = el === el.ownerDocument.documentElement;
      if (root && el.ownerDocument === sheet.ownerDocument) return false;
      const overflow = el.ownerDocument.defaultView.getComputedStyle(el)[across ? 'overflowX' : 'overflowY'];
      if (!root && overflow !== 'auto' && overflow !== 'scroll') continue;
      const [at, room] = across ? [el.scrollLeft, el.scrollWidth - el.clientWidth] : [el.scrollTop, el.scrollHeight - el.clientHeight];
      if (delta > 0 ? at > 0 : at < room - 1) return true;
    }
    return false;
  };
  // Registers the drag once per sheet and returns what removes it, for a sheet that outlives a view's mount.
  const swipers = new WeakMap();
  function swipeToDismiss(sheet) {
    if (swipers.has(sheet)) return swipers.get(sheet);
    let from = null;
    let dragging = false;
    let last = null; // the finger's last point, for the direction of its next move
    let dy = 0;
    const set = (y, animate) => {
      sheet.style.transition = animate ? 'transform .2s ease-out' : 'none';
      sheet.style.transform = y ? `translateY(${y}px)` : '';
      sheet.style.setProperty('--swipe', String(Math.min(1, y / sheet.offsetHeight)));
    };
    const clear = () => { sheet.style.transition = ''; sheet.style.transform = ''; sheet.style.removeProperty('--swipe'); };
    const start = (e) => {
      // A touch on a scroller scrolled down waits (held) and starts dragging where the scroller reaches its top.
      const mayStart = e.touches.length === 1 && swipeMayStart(e.target, sheet);
      const held = e.touches.length === 1 && !mayStart && !e.target.closest(SWIPE_NEVER);
      from = mayStart || held ? { x: e.touches[0].screenX, y: e.touches[0].screenY, at: e.timeStamp, held } : null;
      dragging = false;
      last = e.touches.length === 1 ? { x: e.touches[0].screenX, y: e.touches[0].screenY } : null;
    };
    const move = (e) => {
      // On a modal sheet a one-finger move that nothing in the sheet can scroll is cancelled, so it never reaches the
      // board behind: an iPhone with its keyboard up scrolls the page whatever the html lock says
      // (docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md).
      if (e.touches.length === 1 && last && sheet.matches(':modal')) {
        const [dx, dyMove] = [e.touches[0].screenX - last.x, e.touches[0].screenY - last.y];
        if (!scrollsWith(e.target, sheet, dx, dyMove)) e.preventDefault();
      }
      if (e.touches.length === 1) last = { x: e.touches[0].screenX, y: e.touches[0].screenY };
      if (!from) return;
      if (from.held) {
        if (!swipeMayStart(e.target, sheet)) return;
        from = { x: e.touches[0].screenX, y: e.touches[0].screenY, at: e.timeStamp, held: false };
      }
      dy = e.touches[0].screenY - from.y; // screenY: a frame moves with the sheet, so its clientY would not hold still
      if (!dragging && dy < SWIPE.slop) {
        if (dy < -SWIPE.slop) from = null;
        return;
      }
      dragging = true;
      e.preventDefault();
      set(Math.max(0, dy), false);
    };
    const end = (e) => {
      if (!from || !dragging) { from = null; return; }
      const verdict = e.type === 'touchend' ? swipeVerdict(dy, sheet.offsetHeight, e.timeStamp - from.at) : 'back';
      from = null;
      dragging = false;
      if (verdict === 'dismiss') {
        set(dy, false);
        const cancel = new Event('cancel', { cancelable: true });
        sheet.dispatchEvent(cancel);
        if (!cancel.defaultPrevented) { sheet.close(); return; }
        if (!sheet.open || sheet.classList.contains('closing')) return;
      }
      set(0, true);
    };
    const on = [['close', clear], ['touchstart', start, { passive: true }], ['touchmove', move, { passive: false }], ['touchend', end], ['touchcancel', end]];
    for (const [type, fn, opts] of on) sheet.addEventListener(type, fn, opts);
    // A frame's touches stay in its own document: the drag listens there too, and again for each page the frame loads.
    // A frame of another origin throws and keeps the header-only drag.
    const framed = new Set();
    const listenIn = (frame) => {
      let doc;
      try { doc = frame.contentDocument; } catch { return; }
      if (!doc || framed.has(doc)) return;
      framed.add(doc);
      for (const [type, fn, opts] of on.slice(1)) doc.addEventListener(type, fn, opts);
    };
    const onLoad = (e) => { if (e.target.tagName === 'IFRAME') listenIn(e.target); };
    sheet.addEventListener('load', onLoad, true);
    // A sandboxed frame can't be listened in: its page posts the pull it cancelled (pull-relay.js), and the drag
    // takes it as the touch it was (docs/adr/2026-11-30-1200-a-sandboxed-page-relays-its-pull-to-the-sheet.md).
    const onPull = (e) => {
      if (e.data?.kickflip !== 'pull') return;
      const target = [...sheet.querySelectorAll('iframe')].find((f) => f.contentWindow === e.source);
      if (!target) return;
      const { type, x, y } = e.data;
      const touch = { touches: [{ screenX: x, screenY: y }], target, timeStamp: e.timeStamp, type, preventDefault() {} };
      ({ touchstart: start, touchmove: move, touchend: end, touchcancel: end })[type]?.(touch);
    };
    const win = sheet.ownerDocument?.defaultView; // a test's bare sheet has no window
    win?.addEventListener('message', onPull);
    const stop = () => {
      win?.removeEventListener('message', onPull);
      swipers.delete(sheet);
      for (const [type, fn, opts] of on) sheet.removeEventListener(type, fn, opts);
      sheet.removeEventListener('load', onLoad, true);
      for (const doc of framed) for (const [type, fn, opts] of on.slice(1)) doc.removeEventListener(type, fn, opts);
    };
    swipers.set(sheet, stop);
    return stop;
  }

  Object.assign(globalThis.BoardUI, {
    onBackdrop, outsideBox, sheetHead, makeSheet, closeSheet, openSheet, focusIn, paneShows, focusLeftPane, pushPage, popPage, isTopSheet, openSheets, anchored, opening, opensOver, tappedIn, cutClose, swipeToDismiss, swipeVerdict,
  });
})();
