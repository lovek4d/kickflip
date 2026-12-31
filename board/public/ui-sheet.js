// The one shared sheet every modal is: the sheet stack (openSheet, closeSheet, pushPage), its one Escape, its backdrop
// and strip taps, its focus, its swipe to dismiss, the page's dim behind every modal (dimPage), and
// sheetHead, the header every sheet draws. Load it right after ui.js; it adds to BoardUI. The lightbox and
// BoardDialogs' confirm card are the only dialogs outside the stack, opened by showApart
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

  // docs/adr/2026-12-25-1652-nothing-we-open-puts-a-fixed-box-at-the-top-edge-of-a-phone.md
  // The one dim behind every modal, a cover that is part of the page and scrolls with it (html::after, sheets.css). Each
  // modal darkens what is beneath it by its --dim, less as it is pulled down (--swipe): the modals beneath by a filter,
  // the page by --page-dim on html. still: the change follows a finger, so nothing fades into it.
  function dimPage({ still = false } = {}) {
    // The open modals, bottom first: the stack's, then those outside it, which open over the stack.
    const modals = [...shown.filter((sheet) => shownModal.get(sheet)), ...apart].filter((dialog) => dialog.open && dialog.isConnected !== false);
    let light = 1;
    for (const modal of modals.reverse()) {
      modal.style.filter = light < 1 ? `brightness(${light.toFixed(3)})` : '';
      const style = getComputedStyle(modal);
      light *= 1 - Number(style.getPropertyValue('--dim')) * (1 - Number(style.getPropertyValue('--swipe')));
    }
    const root = document.documentElement;
    root.toggleAttribute('data-dim-still', still);
    root.style.setProperty('--page-dim', (1 - light).toFixed(3));
  }
  // The modals outside the stack, the image viewer (app-lightbox.js) and the confirm card (dialogs.js), open over it by
  // showApart, dimming what is beneath until they close. --page-y is where the page is scrolled to: the viewer is placed
  // in the page there, not fixed (threads.css).
  const apart = [];
  function showApart(dialog) {
    if (dialog.open) return;
    dialog.style.setProperty('--page-y', `${globalThis.scrollY}px`);
    dialog.showModal();
    apart.push(dialog);
    dialog.addEventListener('close', () => { apart.splice(apart.indexOf(dialog), 1); dimPage(); }, { once: true });
    dimPage();
    focusIn(dialog);
  }
  // A modal's ::backdrop, which takes the taps outside it, starts this many px down the screen (sheets.css). A click in
  // the sliver above it, pressed there too, goes to the top modal as one on its ::backdrop. A script's click(), which
  // reads as one at 0,0, is no tap there.
  const BACKDROP_TOP = 8;
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (ev) => {
      if (!ev.isTrusted || ev.clientY >= BACKDROP_TOP || [ev.target, pressedOn].some((el) => el?.closest?.('dialog'))) return;
      const modal = document.elementFromPoint?.(ev.clientX, BACKDROP_TOP + 1)?.closest('dialog:modal');
      if (!modal) return;
      pressedOn = modal;
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: ev.clientX, clientY: ev.clientY }));
    }, true);
    // The reader's --dim changes with the width.
    globalThis.addEventListener?.('resize', () => dimPage());
    // The page can scroll under the viewer, as when the phone turns, and the viewer goes with it.
    globalThis.addEventListener?.('scroll', () => { for (const dialog of apart) dialog.style.setProperty('--page-y', `${globalThis.scrollY}px`); }, { passive: true });
  }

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
  // docs/adr/2026-12-25-0241-sheets-stack-and-only-a-sheet-replaces-one-that-opened-by-itself.md
  // The sheet stack. Every sheet opens through openSheet and closes through closeSheet or its own close(). Whatever the
  // owner opens stacks on the top one, and the ones beneath stay open where they were, each showing as a peek strip above
  // the top one; a tap on a strip closes the sheets above it. A sheet reopened while lower in the stack moves to the top,
  // the ones above it staying open beneath. There are two kinds: a sheet (.reader-sheet, the pane's: the reader, the
  // questions, a build) and every other dialog, a modal. One the board opens by itself (auto: notes following a card)
  // opens only while nothing the owner opened is in the stack, and gives way to the next sheet; a modal replaces nothing.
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
  // Whether the owner opened a sheet or a page in the stack, so the board opens nothing by itself.
  const anchored = () => layers.some((l) => !l.auto);
  // Whether the owner opened this sheet, so what it shows stays under what opens next.
  const owned = (sheet) => layers.some((l) => l.sheet === sheet && !l.page && !l.auto);
  // Whether the pane beside the lanes shows: from 900px, unless the owner collapsed it (col-resize.js). Without it the
  // reader family opens as on a phone, modal, none by itself.
  const paneShows = () => globalThis.matchMedia('(min-width: 900px)').matches && !document.documentElement.classList.contains('pane-collapsed');
  // The pane collapsed or came back: the reader family's open sheets show again modal or not, as they would open now,
  // their stack kept. One that opened by itself closes as the pane goes.
  function refitPane() {
    const modal = !paneShows();
    if (modal) for (const l of layers.filter((x) => !x.page && x.auto && x.sheet.matches('.reader-sheet'))) dismiss(l.sheet);
    for (const l of layers) if (!l.page && l.sheet.matches('.reader-sheet')) l.modal = modal;
    restack();
  }
  // The stacked sheets as they show, bottom first, and those showing again in their place (restack), whose close is
  // no leaving. shownModal: whether each showed modal.
  let shown = [];
  const shownModal = new WeakMap();
  const moving = new Set();
  // A sheet out of the stack loses its strip once it has closed.
  const unstrip = (sheet) => {
    sheet.removeAttribute('data-under');
    sheet.removeAttribute('data-over');
    sheet.style.removeProperty('--depth');
    sheet.style.removeProperty('--below');
    sheet.style.filter = '';
  };
  // What onStack added: each is told after every change of the stack whether a modal sheet covers the page, a sheet playing
  // its close out counting as gone.
  const watchers = new Set();
  // Adds fn(modal). → what removes it.
  function onStack(fn) {
    watchers.add(fn);
    return () => watchers.delete(fn);
  }
  // Each sheet shows at its topmost layer: from the first one out of that order, or shown the other way, each shows
  // again, in order, its scroll kept. A non-modal sheet stacks by its --layer (sheets.css .reader-sheet); over a modal
  // one it shows modal, else it would lie under it, out of reach. Each one beneath the top is a peek
  // strip (data-under, --depth its count from the top), and each one over another stands below the strips (data-over,
  // --below the count beneath it). Each modal one dims what is beneath it (dimPage).
  function restack() {
    const order = layers.map((l) => l.sheet).filter((sheet, i, all) => all.lastIndexOf(sheet) === i);
    for (const sheet of shown) {
      if (order.includes(sheet)) continue;
      if (sheet.classList.contains('closing')) sheet.addEventListener('close', () => { if (!layers.some((l) => l.sheet === sheet)) unstrip(sheet); }, { once: true });
      else unstrip(sheet);
    }
    shown = shown.filter((sheet) => order.includes(sheet));
    const modals = order.map((sheet) => layers.find((l) => l.sheet === sheet && !l.page).modal);
    for (let i = 1; i < modals.length; i++) modals[i] ||= modals[i - 1];
    let kept = -1;
    let from = order.length;
    for (const [i, sheet] of order.entries()) {
      const at = shown.indexOf(sheet);
      if (at <= kept || !sheet.open || shownModal.get(sheet) !== modals[i]) { from = i; break; }
      kept = at;
    }
    for (const [i, sheet] of order.entries()) {
      if (i < from) continue;
      const scrolled = [sheet, ...sheet.querySelectorAll('*')].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop]);
      if (sheet.open) { moving.add(sheet); sheet.close(); moving.delete(sheet); }
      if (modals[i]) sheet.showModal(); else sheet.show();
      shownModal.set(sheet, modals[i]);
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
    dimPage();
    focusTop();
    for (const fn of watchers) fn(order.some((sheet) => shownModal.get(sheet)));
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
  // with no lanes leaves it. Open sheets stay open. The focus moved by keyboard, so it shows (keyboard-focus.js).
  function focusLeftPane(root = document) {
    const lanes = root.querySelector('#lanes');
    if (!lanes) return;
    globalThis.KeyboardFocus.on();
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
  // A sheet marked data-stays closes by its own controls and Escape alone: no tap outside it and no swipe.
  const stays = (sheet) => sheet.matches('[data-stays]');
  // The sheets over sheet's topmost layer close, top first, down to one that stays; with sheet null, every one.
  function closeDownTo(sheet) {
    while (layers.length && !isTopSheet(sheet) && !stays(layers.at(-1).sheet) && shutTop());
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
    // A click in the stack outside the top sheet's box, on a sheet beneath (its strip), closes the sheets above that one.
    document.addEventListener('click', (ev) => {
      const strip = layers.some((l) => l.sheet.contains(ev.target)) && outsideBox(ev, layers.at(-1).sheet) && !document.querySelector(':popover-open')
        && openSheets().slice(0, -1).reverse().find((sheet) => !outsideBox(ev, sheet));
      if (!strip) return;
      ev.preventDefault();
      ev.stopPropagation();
      closeDownTo(strip);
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
  function pushPage(sheet) {
    layers.push({ sheet, page: true, auto: false });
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
  // Scrolls the text box being typed in, if it is in sheet, to between the header and the row of buttons that stick to
  // the top and the foot of its scroller, and inside the scroller's scroll-padding, the room it keeps for what covers it.
  function revealField(sheet) {
    const field = document.activeElement;
    if (!field?.matches('textarea, input') || !sheet.contains(field)) return;
    let scroller = field.parentElement;
    while (scroller !== sheet && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const box = scroller.getBoundingClientRect();
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(scroller);
    const top = (scroller.querySelector('.sheet-head')?.getBoundingClientRect().bottom ?? box.top) + (parseFloat(scrollPaddingTop) || 0) + 8;
    const bottom = (scroller.querySelector('.sheet-actions')?.getBoundingClientRect().top ?? box.bottom) - (parseFloat(scrollPaddingBottom) || 0) - 8;
    const at = field.getBoundingClientRect();
    if (at.top < top) scroller.scrollTop -= top - at.top;
    else if (at.bottom > bottom) scroller.scrollTop += Math.min(at.bottom - bottom, at.top - top);
  }
  // The view's height as each sheet was last fitted to it.
  const fittedHeight = new WeakMap();
  // A view shorter than this, under a keyboard, as a phone's on its side, has no room for a sheet's list and what floats
  // over it: .short.
  const SHORT_VIEW = 300;
  // docs/adr/2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md
  // A sheet's height is CSS's 100dvh, which follows rotation and ignores the keyboard. iOS keeps fixed elements on the
  // layout viewport and slides the view over it, so below 900px, while a keyboard is up, the sheet is .resized: it fills
  // the part in view, --view-top and --view-height, and follows it (sheets.css). Otherwise --kb, the part of the layout
  // viewport covered, lifts the sheet's content above it. A pinch zoom also shrinks the view, and is no keyboard. With no
  // text box typed in nothing covers it, though an iPhone's Home Screen app can read the view short once its keyboard has
  // closed. Each sheet gets its own values, so one inside another's markup never takes its parent's.
  function fit(sheet) {
    const vv = window.visualViewport;
    const resized = globalThis.BoardUI.keyboardUp(window) && !window.matchMedia('(min-width: 900px)').matches;
    const kb = resized || !globalThis.BoardUI.typingIn(document) ? 0 : Math.max(0, Math.round(globalThis.BoardUI.pageHeight(window) - vv.height - vv.offsetTop));
    sheet.style.setProperty('--kb', kb + 'px');
    sheet.style.setProperty('--view-top', vv.offsetTop + 'px');
    sheet.style.setProperty('--view-height', vv.height + 'px');
    sheet.classList.toggle('kb', resized || kb > 0);
    sheet.classList.toggle('resized', resized);
    sheet.classList.toggle('short', (resized || kb > 0) && vv.height < SHORT_VIEW);
    if (resized && vv.height !== fittedHeight.get(sheet)) revealField(sheet);
    fittedHeight.set(sheet, vv.height);
  }
  // Every sheet in the stack follows the keyboard: it is fitted as it opens and again as the view changes, and one that
  // left the stack no longer is.
  const fitOpen = () => { for (const sheet of openSheets()) if (sheet.isConnected !== false) fit(sheet); };
  if (typeof document !== 'undefined') {
    document.addEventListener('animationend', (ev) => { if (!ev.pseudoElement) /** @type {Element} */ (ev.target).classList.remove('opening'); }, true);
    globalThis.visualViewport?.addEventListener('resize', fitOpen);
    globalThis.visualViewport?.addEventListener('scroll', fitOpen);
    // A file picker closing returns focus to the window without a resize.
    globalThis.addEventListener?.('focus', fitOpen);
    document.addEventListener('focusin', (ev) => {
      const sheet = /** @type {Element} */ (ev.target).closest?.('dialog');
      if (sheet?.classList.contains('resized') && openSheets().includes(sheet)) revealField(sheet);
    });
  }
  // The one way a sheet opens, fitted above the phone's keyboard. One that isn't open yet shows (modal unless said
  // otherwise) on top of every open sheet, with its body and every scroller inside it at the top; one already in the stack
  // moves to the top, the sheets above it staying open beneath it. One on its way out is left as it is.
  // auto: the board opens it by itself, which it does only while the owner has nothing open. A sheet opened again by hand
  // is the owner's from then on.
  // centred: a modal centred on the page from 900px up (sheets.css), over the pane rather than in it: there the sheets
  // beneath it show no strip for it; on a phone it is a sheet like any other.
  function openSheet(sheet, { modal = true, auto = false, centred = false } = {}) {
    const opens = !sheet.open;
    // A sheet shut or taken off the page just now is in the stack until its close event, and must not show again.
    for (let at = layers.length - 1; at >= 0; at--) if (!layers[at].sheet.open || layers[at].sheet.isConnected === false) unstack(at);
    if (auto && anchored()) return;
    centred &&= globalThis.matchMedia('(min-width: 900px)').matches;
    const own = () => layers.find((l) => l.sheet === sheet && !l.page);
    if (sheet.open && !own()) return;
    // A sheet takes the place of what opened by itself.
    if (sheet.matches('.reader-sheet')) for (const l of layers.filter((x) => x.auto && x.sheet !== sheet)) dismiss(l.sheet);
    if (own()) {
      raise(sheet);
      own().auto &&= auto;
      restack();
      return;
    }
    // A sheet shut by its own close(), a swipe or a view's unmount, leaves the stack too; one shown again since stays.
    const layer = { sheet, modal, auto, centred, shut: () => { if (!sheet.open && !moving.has(sheet)) leaveLayer(sheet); } };
    sheet.addEventListener('close', layer.shut);
    layers.push(layer);
    // The slide plays as a sheet opens and at no other time: a turn across 900px changes which slide the stylesheet
    // names, and a slide named anew plays again.
    if (opens) sheet.classList.add('opening');
    restack();
    // With no slide to end, as under reduced motion, it is over already.
    if (opens && getComputedStyle(sheet).animationName === 'none') sheet.classList.remove('opening');
    for (const el of [sheet, ...sheet.querySelectorAll('*')]) if (el.scrollTop) el.scrollTop = 0;
    sheet.classList.add('keyboard-sheet');
    fittedHeight.delete(sheet);
    fit(sheet);
  }
  // open() opens sheets as if those apart(sheet) picks weren't in the stack, and they go back on top of what it opened.
  function openBeneath(apart, open) {
    const over = layers.filter((l) => apart(l.sheet));
    for (const layer of over) layers.splice(layers.indexOf(layer), 1);
    open();
    layers.push(...over);
    if (over.length) restack();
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
  // leaving. Its own controls close it through closeSheet. stays: it is marked data-stays. → the dialog
  function makeSheet({ id = '', className = '', labelledBy, html, centred = false, stays = false, closed = () => {} }) {
    const previous = document.activeElement;
    const el = document.createElement('dialog');
    if (id) el.setAttribute('id', id);
    el.setAttribute('class', `sheet ${className}`.trim());
    el.setAttribute('aria-labelledby', labelledBy);
    if (stays) el.setAttribute('data-stays', '');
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
  // A finger on one of these never drags the sheet: a text box, a popup drawn over the sheet, which scrolls itself, or a
  // control the finger drags along (runs-sheet.js bars).
  const SWIPE_NEVER = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .popup, [data-drag]';
  const SHEET_HEAD = '.sheet-head, .reader-head';
  // Whether a touch that starts on target may drag the sheet: on the sheet's header always, anywhere else only with
  // every scroller between the finger and the sheet at its top and the sheet's own top in view. A touch that starts
  // lower down only scrolls, however far it pulls
  // (docs/adr/2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md).
  const swipeMayStart = (target, sheet) => {
    if (target.closest(SHEET_HEAD)) return true;
    if (target.closest(SWIPE_NEVER)) return false;
    // An iPhone slides the view down the page to show a tapped field, which can take the sheet's top off the screen.
    if (sheet.getBoundingClientRect().top < globalThis.BoardUI.viewCorner(globalThis).top) return false;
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
      dimPage({ still: !animate });
    };
    const clear = () => { sheet.style.transition = ''; sheet.style.transform = ''; sheet.style.removeProperty('--swipe'); };
    const start = (e) => {
      last = e.touches.length === 1 ? { x: e.touches[0].screenX, y: e.touches[0].screenY } : null;
      from = last && !stays(sheet) && swipeMayStart(e.target, sheet) ? { y: last.y, at: e.timeStamp } : null;
      dragging = false;
    };
    const move = (e) => {
      // On a modal sheet a one-finger move that nothing in the sheet can scroll is cancelled, so it never reaches the
      // board behind: an iPhone with its keyboard up scrolls the page whatever the html lock says
      // (docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md).
      // A pull down on the header is the drag's too, though the form it sticks to the top of has room to scroll.
      if (e.touches.length === 1 && last && sheet.matches(':modal')) {
        const [dx, dyMove] = [e.touches[0].screenX - last.x, e.touches[0].screenY - last.y];
        const drags = from && dyMove > Math.abs(dx) && e.target.closest(SHEET_HEAD);
        if (drags || !scrollsWith(e.target, sheet, dx, dyMove)) e.preventDefault();
      }
      if (e.touches.length === 1) last = { x: e.touches[0].screenX, y: e.touches[0].screenY };
      if (!from) return;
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
    onBackdrop, outsideBox, showApart, sheetHead, makeSheet, closeSheet, openSheet, openBeneath, onStack, focusIn, paneShows, focusLeftPane, pushPage, popPage, isTopSheet, openSheets, anchored, owned, cutClose, swipeToDismiss, swipeVerdict,
  });
})();
