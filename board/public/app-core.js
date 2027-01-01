// The board view's shared helpers, which the other parts take from B. Register it first, after app.js.
BoardView.part((B) => {
  const { $, state } = B;

  const focusedField = () => {
    const a = document.activeElement;
    return a && B.root.contains(a) && a.matches('textarea, input') ? a : null;
  };
  // → the selector of field's box as drawn anew (a reply box from its draft), by its form; null for any other field.
  function boxOf(field) {
    const form = field.closest('form[data-reply]');
    return form && `form[data-reply="${CSS.escape(form.dataset.reply)}"] textarea`;
  }
  // → a function finding field after a repaint: the same node, else the box drawn anew in its place.
  function finder(field) {
    const again = boxOf(field);
    return () => (field.isConnected ? field : again && $(again));
  }

  // Runs paint, a repaint through ui.js setHTML, then gives the field being typed in its focus and cursor back when it
  // lost them, which setHTML avoids for a node it moves. A card that moved into a closed lane or fold opens it, since a
  // field there can't keep focus. Refocusing doesn't scroll: steady does.
  function keepFocus(paint) {
    const field = focusedField();
    const find = field && finder(field);
    const sel = field ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
    paint();
    const el = find?.();
    if (!el) return;
    for (let d = el.closest('details:not([open])'); d; d = d.closest('details:not([open])')) globalThis.BoardUI.setFold(d, true);
    if (document.activeElement === el) return;
    el.focus({ preventScroll: true });
    if (sel[0] != null) el.setSelectionRange(...sel);
  }

  // The board's scroll: from 900px the column beside the pane scrolls itself (page.css .split > main), so its bar sits on
  // the pane's edge; below, the page does.
  const column = () => (matchMedia('(min-width: 900px)').matches ? B.root.querySelector('.split > main') : null);
  const scrollNow = () => column()?.scrollTop ?? scrollY;
  const scrollToY = (y) => { if (column()) column().scrollTop = y; else scrollTo(0, y); };
  // To a position, never by an amount: Safari lands a scrollBy twice on a column that has just begun to scroll.
  const scrollByY = (dy) => scrollToY(scrollNow() + dy);
  const topOf = (el) => el.getBoundingClientRect().top;
  const laneOf = (card) => card.closest('[data-lane]')?.dataset.lane;
  // Whether card is in a shut lane or fold, where it shows nowhere, though the browser may still give it a box.
  const tucked = (card) => Boolean(card.parentElement.closest('details:not([open])'));
  // The height of the room above the board (roomAbove): scrolled no further than this, the board is at its very top.
  let above = 0;
  const atTop = () => scrollNow() <= above;
  // On screen: any part of the box of a shown card, title or line is in the viewport. The screen is the scrolling column
  // below the header from 900px, the window below that.
  const screen = () => { const r = column()?.getBoundingClientRect(); return { top: Math.max(r?.top ?? 0, 0), bottom: Math.min(r?.bottom ?? innerHeight, innerHeight) }; };
  const onScreen = (el) => { const r = el.getBoundingClientRect(); const s = screen(); return !tucked(el.matches('summary') ? el.parentElement : el) && r.bottom > Math.max(r.top, s.top) && r.top < s.bottom; };
  // Filling the screen: the card's box spans all of it, so the card moving leaves the screen looking the same.
  const fillsScreen = (card) => { const r = card.getBoundingClientRect(); const s = screen(); return r.top <= s.top && r.bottom >= s.bottom; };
  // → a function finding card key after a repaint while it shows, in lane when lane is given.
  const findCard = (key, lane) => () => {
    const card = $(`details.item[data-key="${CSS.escape(key)}"]`);
    if (!card || tucked(card)) return null;
    const r = card.getBoundingClientRect();
    return r.bottom > r.top && (lane === undefined || laneOf(card) === lane) ? card : null;
  };
  const shownEl = (el) => (el && el.getBoundingClientRect().height > 0 ? el : null);
  // An anchor is {find, top, key?}: a function finding it again after a repaint, null once it doesn't show, its top on
  // screen, and the card it is of or in. inSight: a card, which goes to the screen's top where it would lie whole above it
  // (inSightTop). rise: a link's landing (land). atTop: the board's very top.
  const named = (attr, el) => `[${attr}="${CSS.escape(el.getAttribute(attr))}"]`;
  // What a line at the top of the screen is part of: a lane's title, a card or a New task's row.
  const PARTS = 'details.lane > summary, details.item, #newStrip .new-entry';
  // → a function finding part after a repaint: a card only in the lane it is in now unless it is followed, since one that
  // changed lane is the one leaving.
  function partFinder(part, followed) {
    if (part.matches('details.item')) return findCard(part.dataset.key, followed ? undefined : laneOf(part));
    const selector = part.matches('summary') ? `details.lane${named('data-lane', part.parentElement)} > summary` : `#newStrip .new-entry${named('data-new', part)}`;
    return () => shownEl($(selector));
  }
  // The anchors in what find finds, part key or its messages: the first line that starts on screen, then each thread
  // message any of which is.
  function* readIn(key, find) {
    const { top, bottom } = screen();
    const line = globalThis.BoardUI.readingLine(find, { top, bottom });
    if (line) yield { key, find: line.find, top: top + line.offset };
    for (const msg of find().querySelectorAll('[data-line]')) {
      if (onScreen(msg)) yield { key, find: () => shownEl(find()?.querySelector(named('data-line', msg))), top: topOf(msg) };
    }
  }
  // The anchors in the thread of the card find finds, its reply box last, none while it is shut or its thread isn't drawn.
  function* threadIn(key, find) {
    const messages = () => find()?.querySelector('.msgs');
    const box = () => shownEl(find()?.querySelector('form[data-reply]'));
    if (!find()?.open || !messages()) return;
    yield* readIn(key, messages);
    const form = box();
    if (form && onScreen(form)) yield { key, find: box, top: topOf(form) };
  }
  // The anchors in part, the first at the screen's top: its own top where that is on screen, else the line being read in
  // it, then its thread's messages. A followed card ends with the card itself, wherever it starts.
  function* placesIn(part, followed) {
    const { key } = part.dataset;
    const find = partFinder(part, followed);
    const { top } = screen();
    const at = topOf(part);
    if (at < top) yield* readIn(key, find);
    if (at >= top || followed) yield { key, find, top: at, inSight: part.matches('details.item') };
  }
  // The lines on screen, the top one first. A card filling the screen is followed into any lane, so the screen looks the
  // same; one with only its last edge on screen has no line there and gives way to the next.
  function* lines(cardsOnly) {
    for (const part of B.$$(cardsOnly ? 'details.item' : PARTS)) {
      if (onScreen(part)) yield* placesIn(part, part.matches('details.item') && fillsScreen(part));
    }
  }
  // A field in a dialog doesn't move with the page, nor does the search's in its bar, so neither is held.
  function fieldAnchor() {
    const field = focusedField();
    return field && !field.closest('dialog, #searchBar') ? { find: finder(field), top: topOf(field) } : null;
  }
  // The field a repaint blurred, which stays the anchor, drawn anew or not yet, until the owner scrolls or presses
  // something: a phone doesn't raise its keyboard for the refocus, and the keyboard closing resizes and scrolls the page
  // without the owner doing either. A card a link landed on (land) is pinned the same way, and so is what the end of a
  // search held while the keyboard closes (keyboard, set by steadyPastKeyboard).
  let pinned = null;
  // Counts the owner's scrolls and presses, so a caller can tell whether they moved since a landing.
  let moves = 0;
  const ownerMoves = () => moves;
  // The card the open sheets were opened from, {key, places}: the anchors in it, its thread's first since a tap in the
  // sheet can change the lines above that (threadIn, placesIn), the last the card itself, the
  // first that shows going back to its top as the last modal sheet closes, in any lane it is drawn in (returnToSource). A
  // landing, or a scroll the board makes, forgets it.
  let source = null;
  // Whether a modal sheet covers the board.
  let covered = false;
  // The place recorded once the board was last still (settleBoard): an anchor, and its offset below the screen's top.
  let settled = null;
  // That place while a turn of the phone keeps it, with over, whether the phone is done turning. Kept until the owner's
  // next touch on the board, and none is recorded meanwhile, so turning back is exact.
  let turned = null;
  // The card last tapped, {key, moves, top}: a scroll or press since voids it.
  let tapped = null;
  // The source's anchors as they are on screen now; one that doesn't show keeps the top it had.
  const sourceNow = () => source.places.map((place) => retop(place) ?? place);
  // When each thing the board holds ends, by what happened. The source ends as the last sheet closes too
  // (returnToSource), and a pinned one once it no longer shows (take).
  const ended = {
    // One in a sheet over the board leaves the turn's place, as it leaves the source.
    press() { pinned = null; if (!covered) turned = null; moves++; },
    scroll() { if (pinned?.rise !== undefined) pinned = null; turned = null; moves++; },
    // A landing, or a scroll the board makes itself.
    boardScroll() { source = null; tapped = null; acted = null; pinned = null; turned = null; },
  };
  // The card the owner's last tap acted on, {key, moves}: a scroll or press since voids it. Its thread is held meanwhile,
  // as the tap's answer can change the lines above that again.
  let acted = null;
  // Whether that tap is being drawn, while drawTap runs.
  let drawing = false;
  // Runs write, which puts the owner's tap on card key in the outbox, whose listeners repaint before it returns, so that
  // repaint holds the card. A New task's has no key.
  function drawTap(key, write) {
    acted = key ? { key, moves } : null;
    drawing = Boolean(key);
    try { write(); } finally { drawing = false; }
  }
  // The anchors for the card being tapped, while any of it is on screen: the lines being read in its thread, as the tap
  // can change those above, then its own top. It is followed into any lane but into Done, where the page keeps the cards
  // around it
  // ([A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)).
  function* tapAnchors() {
    if (!drawing) return;
    const { key } = acted;
    const find = findCard(key);
    const card = find();
    if (!card || !onScreen(card)) return;
    const wasDone = laneOf(card) === 'done';
    const stays = () => { const now = find(); return now && (wasDone || laneOf(now) !== 'done') ? now : null; };
    yield* threadIn(key, stays);
    yield { key, find: stays, top: topOf(card), inSight: true };
  }
  // docs/adr/2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md
  // What the board holds, the first of these that shows: every repaint, size change and end of a search tries each in turn,
  // since it may take the first away. tap: the tapAnchors of the repaint a tap makes, which no later read has. cardsOnly:
  // the end of a search holds a card it found, not a lane's title or the top of its results, which would leave that card
  // behind.
  function* holding(tap = [], cardsOnly = false) {
    // Itself taken from this order, before the turn.
    const place = retop(turned);
    if (place) yield place;
    const field = fieldAnchor();
    if (field) yield field;
    yield* tap;
    if (pinned) yield pinned;
    if (atTop() && !cardsOnly) { yield { atTop: true, find: () => B.root, top: 0 }; return; }
    const card = !cardsOnly && acted?.moves === moves && findCard(acted.key)();
    if (card) yield* threadIn(acted.key, findCard(acted.key, laneOf(card)));
    yield* lines(cardsOnly);
  }
  // → held with its top as it is now, null once it doesn't show.
  function retop(held) {
    const el = held?.find();
    return el ? { ...held, top: topOf(el) } : null;
  }
  // What the board holds between repaints, in holding's order, and the page's scroll it was taken at or held to. A scroll
  // event at that same scroll moved nothing: Chrome sends one late, after a size change in the same frame, so taking the
  // anchors then would take the shifted layout.
  let anchors = [];
  let anchorY = 0;
  // The part of a pixel the last hold left what it held off its top by, as the page scrolls by whole ones. The next hold
  // counts it in, else each would add its own and the page would creep.
  let owed = 0;
  const asMeant = (held) => ({ ...held, top: held.top + owed });
  // Takes them as they are now, after each steady and holdBelow and on each scroll, so the owner's own scrolling moves
  // them. A pin keeps its top while a phone's keyboard closes under it, and so does kept, the one just held, where the page
  // ended short of it. The place a turn goes back to is recorded anew once the board has been still since; none is while a
  // turn's is kept, and asking would put off a scrolled sheet's.
  function take(kept) {
    if (!pinned?.keyboard || !pinned.find()) pinned = retop(pinned);
    anchors = [...(kept ? [kept] : []), ...[...holding()].map(asMeant)];
    anchorY = scrollNow();
    if (!turned) globalThis.BoardUI.rest(settleBoard);
  }
  // Scrolls el's top to the top of the screen, a gap clear of the status bar or the header above it and of a banner lying
  // over the board (--late-h, app-banner.js), or as near as the page goes.
  function alignTop(el) {
    el.style.scrollMarginTop = 'calc(env(safe-area-inset-top) + var(--late-h, 0px) + 8px)';
    el.scrollIntoView({ block: 'start' });
  }
  // → where to hold card for top: a card closed since that would lie whole above the screen, its owner having read far
  // down it, goes to the screen's top.
  const inSightTop = (card, top) => (!card.open && top + card.getBoundingClientRect().height <= screen().top ? screen().top : top);
  // → whether anchor is still shown, after scrolling the page by however far it moved. A landing the owner hasn't
  // scrolled or pressed since (rise is moves as it landed) is aligned again instead, so it rises as the page grows below.
  function hold({ find, top, rise, inSight, atTop: toBoardTop }) {
    const el = find();
    if (!el) return false;
    owed = 0;
    // Never down to it: Safari's bounce past the top reads as a scroll below 0.
    if (toBoardTop) { if (!atTop()) scrollToY(above); return true; }
    if (rise === moves) { alignTop(el); return true; }
    const to = inSight ? inSightTop(el, top) : top;
    const off = topOf(el) - to;
    const whole = Math.round(off);
    if (whole) scrollByY(whole);
    owed = whole - off;
    return true;
  }
  // Runs paint, a repaint, through keepFocus and keeps what the board holds where it was on screen, scrolling the page by
  // however far it moved, in the same task so nothing visibly jumps
  // (docs/adr/2026-10-30-1637-an-open-card-moves-at-once-and-the-page-follows-it.md). With nothing to hold the page stays
  // where it was. moved: the keys of the cards a tap of the owner's moves in this repaint, as it is made, saved or refused,
  // which the page doesn't follow, so the cards around them stay; but for the card being tapped (tapAnchors) and the box
  // typed in ([A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)).
  // cardsOnly: as holding takes it. → the anchor it held.
  function steady(paint, { moved = new Set(), cardsOnly = false } = {}) {
    // A size change the watcher is still to hear of is held first, else the shifted layout would be what is held.
    if (!turned && scrollNow() === anchorY) anchors.find(hold);
    const typing = fieldAnchor();
    if (moved.has(source?.key)) source = null;
    if (moved.has(turned?.key)) turned = null;
    const tap = [...tapAnchors()];
    const held = [...holding(tap, cardsOnly)].filter((a) => tap.includes(a) || !moved.has(a.key)).map(asMeant);
    keepFocus(paint);
    const kept = held.find(hold);
    if (typing) pinned = typing;
    take();
    return kept;
  }
  // steady for the end of a search. A phone's keyboard may close with it, which resizes the page and can scroll it, so
  // what was held is pinned at its top until the keyboard is down.
  const vv = window.visualViewport;
  const keyboardUp = () => Boolean(vv) && globalThis.BoardUI.keyboardUp(window);
  function steadyPastKeyboard(paint, options) {
    const kept = steady(paint, options);
    if (kept && keyboardUp()) { pinned = { ...kept, keyboard: true }; take(); }
    return kept;
  }
  // → whether such a pin was put back at its top, the keyboard having moved the page.
  function holdPastKeyboard() {
    if (!pinned?.keyboard || !hold(pinned)) return false;
    anchorY = scrollNow();
    return true;
  }
  if (vv) B.on(vv, 'resize', () => { if (holdPastKeyboard() && !keyboardUp()) { pinned = null; take(); } });
  // A size change on the board outside a repaint (a card or lane opening or shutting, an image loading, a font
  // settling) keeps the anchor in place. One that no longer shows, such as a card in a lane just shut, gives way to the
  // next.
  const watcher = new ResizeObserver(() => { if (!holdTurn() && anchors.length) take(anchors.find(hold)); });
  watcher.observe(B.root);
  watcher.observe($('#lanes'));
  B.atUnmount(() => watcher.disconnect());
  // Captured on the window: an element's scroll doesn't bubble, and the page's and the column's both land here.
  B.on(window, 'scroll', () => {
    if (scrollNow() === anchorY) return;
    // While the phone turns a scroll is the browser's, and is undone. Behind a sheet none is the owner's either.
    if (turned && (covered || !turned.over)) { if (!covered) holdTurn(); return; }
    if (holdPastKeyboard()) return;
    ended.scroll();
    owed = 0;
    take();
  }, { capture: true, passive: true });
  // A text box taking focus becomes the anchor at once, so a size change above it, outside a repaint, moves the page
  // with it. Leaving it gives the anchor back to the line at the top of the screen.
  B.on(B.root, 'focusin', () => take());
  // A press or a key in the search bar isn't the owner moving on the board, nor is Esc anywhere, which only closes what is
  // open. A wheel or a drag is, from the bar too, but for a finger still on the × of a bar it closed.
  const within = (ev, selector) => Boolean(ev.target.closest?.(selector));
  for (const type of ['pointerdown', 'keydown']) B.on(window, type, (ev) => { if (ev.key !== 'Escape' && !within(ev, '#searchBar')) ended.press(); }, { capture: true, passive: true });
  for (const type of ['wheel', 'touchmove']) B.on(window, type, (ev) => { if (!within(ev, '#searchBar[hidden]')) ended.press(); }, { capture: true, passive: true });
  B.on(B.root, 'focusout', () => setTimeout(() => take()));
  // docs/adr/2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md
  // Records the first thing the board holds, or behind a sheet the card it was opened from.
  function settleBoard() {
    if (turned) return;
    const held = source ? sourceNow().find((place) => place.find()) : holding().next().value;
    settled = held ? { ...held, offset: held.top - screen().top } : null;
  }
  // → whether the board was put back at the turn's place. A phone on its side shows less than half the height, so what
  // was further down than that sits at the screen's foot, above the bottom bar and the keyboard.
  function holdTurn() {
    if (!turned) return false;
    const el = turned.find();
    if (!el) { turned = null; return false; }
    const { top, bottom } = screen();
    const bar = column() ? 0 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 0;
    const foot = Math.min(bottom - bar, vv ? vv.offsetTop + vv.height : bottom);
    const lowest = Math.max(0, foot - top - el.getBoundingClientRect().height);
    hold({ ...turned, top: top + Math.min(turned.offset, lowest) });
    // The source goes back, as its sheets close, to where the turn left it.
    if (source) source.places = sourceNow();
    take();
    return true;
  }
  B.atUnmount(globalThis.BoardUI.onTurn({
    settle: settleBoard,
    start() { turned = settled && { ...settled, over: false }; },
    hold(last) {
      if (!holdTurn() || !last) return;
      if (turned.atTop) turned = null; else turned.over = true;
    },
  }));
  // Runs change, Show more's, which grows a thread above its reply form, and scrolls the page by the form's move so the
  // form, and every message below the change, stays where it was on screen: the page above takes the height
  // (docs/adr/2026-11-15-1600-expanding-in-a-thread-grows-it-upward.md).
  function holdBelow(thread, change) {
    const form = thread.querySelector('form[data-reply]');
    const top = topOf(form);
    change();
    const after = topOf(form);
    if (after !== top) scrollByY(after - top);
    take();
  }
  // → the cards on screen, the top one first, each with its lane and how far below the screen's top it starts (less than
  // none when it starts above); none at the board's own top, which a reload keeps as it is.
  function cardsAtTop() {
    if (scrollNow() <= 0) return [];
    const { top } = screen();
    return [...B.$$('details.item')].filter(onScreen).map((d) => ({ key: d.dataset.key, lane: laneOf(d), offset: topOf(d) - top }));
  }
  // Scrolls the first of places that shows back to its top. → whether one does.
  function putBack(places) {
    const shown = places.some(hold);
    if (shown) take();
    return shown;
  }
  // Puts the first of those still in its lane back where it was. With none shown and one of them in Done, which a load
  // starts shut (docs/adr/2026-12-25-1742-done-starts-shut-on-each-load.md), the page lands on Done's title. With none
  // left, the scroll is left as it is.
  function returnToCard(tops = []) {
    if (tops.some(({ key, lane, offset }) => putBack([{ find: findCard(key, lane), top: screen().top + offset, inSight: true }]))) return;
    if (!tops.some((t) => t.lane === 'done')) return;
    const title = () => $('details.lane[data-lane="done"]:not([open]) > summary');
    const shut = title();
    if (shut) land(shut, title);
  }

  // docs/adr/2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md
  // As the first modal sheet opens from a tap in a card, or after a link lands on one (land), that card is the source,
  // noted with its top on screen (tapped's own top, when a reload or a switch of boards brings the sheets back).
  B.on(B.root, 'click', (ev) => {
    if (ev.target.closest?.('dialog')) return;
    const key = ev.target.closest?.('details.item')?.dataset.key;
    tapped = key ? { key, moves } : null;
  }, true);
  B.atUnmount(globalThis.BoardUI.onStack((modal) => {
    covered = modal;
    // A sheet can close itself in the middle of a repaint, whose own hold comes after, so the card goes back once that
    // is done.
    if (!modal) { if (source) queueMicrotask(returnToSource); return; }
    takeSource();
  }));
  // Notes the tapped card as the source, unless one is noted already or the owner has scrolled or pressed since the tap.
  function takeSource() {
    if (source || tapped?.moves !== moves) return;
    const { key, top } = tapped;
    const find = findCard(key);
    const card = find();
    if (card) source = { key, places: top === undefined ? [...threadIn(key, find), ...placesIn(card, true)] : [{ key, find, top, inSight: true }] };
  }
  // Another sheet opened by now keeps the source.
  function returnToSource() {
    if (covered || !source) return;
    const { places } = source;
    source = null;
    if (!holdTurn()) putBack(places);
  }
  // Where the owner left the board, kept for its next mount in this page or a reload: the page's scroll, the cards on
  // screen, the card its open sheets were opened from (from) and the box they were typing in, as it unmounts or at their
  // last press outside the board, such as on a sidebar row, which takes the focus first.
  // The header's logo, which opens the sidebar, counts as outside.
  let held = null;
  B.on(document, 'pointerdown', (e) => {
    const outside = !B.root.contains(e.target) || e.target.closest?.('.top a.hub');
    held = outside ? focusedField() || held : null;
  }, true);
  // A board left before its first render keeps the place it hadn't returned to yet.
  let place = B.place;
  B.keep(() => {
    if (place) return { y: place.y, tops: place.tops, from: place.from, reloaded: place.reloaded, box: place.box };
    const field = focusedField() || (held?.isConnected ? held : null);
    const selector = field && boxOf(field);
    const from = source && { key: source.key, offset: source.places.at(-1).top - screen().top };
    return { y: scrollNow(), tops: cardsAtTop(), from, box: selector ? { selector, selection: [field.selectionStart, field.selectionEnd, field.selectionDirection], top: field.scrollTop } : null };
  });
  // The sheets open as the board unmounts or the page goes, in stack order: a part registers its sheet with
  // keepSheet(name, sheet, save, reopen), save() → what it shows, as JSON since a reload stores it, or null, reopen(that)
  // opens it again, or leaves it shut when its subject has left the board; restorePlace reopens each in the same order.
  // Every sheet registers; the lightbox isn't one.
  const sheetParts = new Map();
  B.keepSheet = (name, sheet, save, reopen) => sheetParts.set(name, { sheet, save, reopen });
  B.keep(() => {
    if (place) return { sheets: place.sheets };
    const open = BoardUI.openSheets();
    const parts = [...sheetParts].filter(([, p]) => open.includes(p.sheet)).sort(([, a], [, b]) => open.indexOf(a.sheet) - open.indexOf(b.sheet));
    return { sheets: parts.flatMap(([name, p]) => { const state = p.save(); return state ? [{ name, state }] : []; }) };
  });
  // Only the first call restores, and none when a fresh link names a card (linked). A phone's keyboard would open for the
  // focus, so only a mouse or trackpad gets the box back (sidebar.js DESKTOP).
  function restorePlace({ linked = false } = {}) {
    const p = place;
    place = null;
    if (!p || linked) return;
    // A sheet that isn't the board's own, such as Board Settings, which its address opens before the board loads, stays
    // on top.
    const own = new Set([...sheetParts.values()].map((part) => part.sheet));
    // The first modal sheet to come back notes the card they were opened from again.
    tapped = p.from ? { key: p.from.key, moves, top: screen().top + p.from.offset } : null;
    BoardUI.openBeneath((sheet) => !own.has(sheet), () => {
      for (const { name, state } of p.sheets || []) sheetParts.get(name)?.reopen(state);
    });
    tapped = null;
    scrollToY(p.y);
    // The card behind the sheets goes back to its own place. Without one, after a reload the cards may have changed, so
    // the place is a card's, the scroll above its fallback.
    if (source) putBack(source.places);
    else if (p.reloaded) returnToCard(p.tops);
    const box = p.box && $(p.box.selector);
    if (!box || box.closest('details:not([open])') || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(...p.box.selection);
    box.scrollTop = p.box.top;
  }

  // Scrolls el into view for a scroll the board makes itself, and takes the anchor at the new place at once: a repaint before
  // the scroll's own event would otherwise hold the pinned card at its old place and undo the scroll. Whatever was held is
  // dropped.
  function scrollInto(el, options) {
    el.scrollIntoView(options);
    ended.boardScroll();
    take();
  }

  // docs/adr/2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md
  // Lands the page on el, a card or a New task's row, as a link to it does: its top comes to the top of the screen
  // (alignTop), on screen already or not, and it is the anchor, which find finds again after a repaint, until the owner
  // scrolls or presses. No room is added for it: one near the end lands as high as the page goes, and rises as the page
  // grows below, such as by its own thread arriving.
  // docs/adr/2026-12-24-1714-no-room-is-added-under-the-lanes.md
  function land(el, find = findCard(el.dataset.key)) {
    alignTop(el);
    ended.boardScroll();
    // A card landed on counts as tapped, for the sheet the link opens next, and is at once the source of one already open.
    const { key } = el.dataset;
    tapped = key ? { key, moves } : null;
    if (covered) takeSource();
    pinned = { find, top: topOf(el), rise: moves };
    take();
  }

  // [A send still trying after 15 seconds is named in a banner over the board](../../docs/adr/2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md)
  // Makes the room above the board (#lateRoom) height px tall, for what lies over its top, the scroll moving as far so
  // that nothing on screen moves. It is given back only as far as it has been scrolled past. A board too short to scroll
  // that far takes the rest below (#lateUnder).
  function roomAbove(height) {
    const y = scrollNow();
    // Safari's bounce past the top reads as a scroll below 0, which makes no room.
    const next = height > above ? height : above - Math.max(0, Math.min(above - height, y));
    if (next === above) return;
    const to = y + next - above;
    const col = column();
    const under = $('#lateUnder');
    $('#lateRoom').style.height = `${next}px`;
    above = next;
    under.style.height = '0px';
    const end = topOf(under) - (col ? topOf(col) : 0) + scrollNow() + parseFloat(getComputedStyle($('.split > main')).paddingBottom);
    under.style.height = `${Math.max(0, to + (col ? col.clientHeight : innerHeight) - end)}px`;
    scrollToY(to);
    take();
  }

  // Puts the board's scroll at its top, as a search does as its words change, and takes the anchor there, so the next
  // repaint holds nothing from where the page was. It counts as the owner's move, so a link still landing on load leaves
  // the page to them.
  function toTop() {
    scrollToY(0);
    ended.boardScroll();
    moves++;
    take();
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Read marks live on the board, one set for every device: each card's readAt, the newest message the owner has seen
  // on it (docs/adr/2026-11-05-0910-read-marks-live-on-the-board.md). seen is card key → the later of the board's mark
  // and this page's own, so a card read here reads at once, before the board comes back with it. seenBefore is an open
  // card's mark from before it opened, where its thread's unread lines start (app-threads.js); a card closing drops it,
  // and a board left and opened again in this page keeps it.
  const seen = Object.create(null);
  const seenBefore = new Map(B.place?.seenBefore);
  B.keep(() => ({ seenBefore: [...seenBefore] }));
  function takeMarks(items) {
    for (const it of items) if (String(it.readAt || '') > (seen[it.key] || '')) seen[it.key] = it.readAt;
  }
  // [[card key, time]] → each card read up to its time, here at once and on the board for every device, which the mark
  // reaches however many tries it takes (app-outbox.js sendRead).
  function markRead(pairs) {
    const marks = Object.fromEntries(pairs.filter(([key, at]) => at && String(at) > (seen[key] || '')));
    if (!Object.keys(marks).length) return;
    Object.assign(seen, marks);
    B.outbox.sendRead(marks);
  }
  // The newest message card it shows: its counted messages (domain.mjs othersAt) and its questions' asks.
  const newestOf = (it) => [...(it.othersAt || []), ...(it.questions?.askedAt || [])].filter(Boolean).map(String).sort().pop();
  // Card it, open, keeps its mark from before it opened, where its unread lines start. Its lines read as they show
  // (app-threads.js watchUnread); only a card never read starts read, at its newest message.
  function markSeen(it) {
    if (!it) return;
    if (!seenBefore.has(it.key)) seenBefore.set(it.key, seen[it.key] || null);
    if (!seen[it.key]) markRead([[it.key, newestOf(it)]]);
  }

  // The ui-links.js linkContext for text shown on item `key`'s card or thread (none for no item). A landed board is
  // never written to, so its contexts are kept until another takes its place.
  let linked = {};
  const links = (key = null) => {
    if (!linked.of || linked.board !== state.board) linked = { board: state.board, of: BoardUI.linkContexts(state.board?.items, { offBoard: state.board?.offBoard }) };
    return linked.of(key);
  };
  const svg = (body, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

  const dialogs = globalThis.BoardDialogs;
  const controller = new AbortController();
  B.atUnmount(() => controller.abort());
  const confirm = (message, labels) => dialogs.confirm(message, { ...labels, signal: controller.signal });
  const notice = dialogs.notice;

  Object.assign(B, { screen, land, toTop, roomAbove,ownerMoves, scrollInto, drawTap, steady, steadyPastKeyboard, holdBelow, restorePlace, plural, seen, seenBefore, takeMarks, markRead, markSeen, links, svg, confirm, notice });
});
