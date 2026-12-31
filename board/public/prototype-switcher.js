// The full-bleed prototype viewer's controls (docs/adr/2026-10-29-1639-prototypes-come-on-request.md,
// docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md,
// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md,
// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md,
// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md).
// Load it with a relative src after claude.js, on a page whose header leads with the back arrow, then call
//   const sw = PrototypeSwitcher.mount({ prototypeOptions: { A: 'Name', … }, initial: 'A', render(key) {…}, demo: page?, above: el? })
// render runs at mount and on each switch; sw.prototypeOption is the current key. A prototypeOption is one of the page's
// designs, and an option of the question it may be opened for is always question.options'. The page's header is hidden: a ✕ at the top
// right goes back as its back arrow does. Framed in the board's reader sheet, the sheet's header takes the ✕'s and the
// Round pill's place. The selector is a pill floating over the design, which drags anywhere on the page by any part of
// it, whole in the part of the page the owner can see: the current option's name over a letter per option. ←/→ and a sideways swipe switch too, unless a field has focus,
// and the option stays in ?variant=. The page opens on the option its address names, else the one it last showed on any
// device (docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md), else initial. With ?q=<owner question id> the pill also holds two tools for that question:
//   the pencil   opens the note, and is filled while the note has words
//   the check    picks the design and goes back to the question, whose Send sends the pick and note. The pick is the
//                question's, when one of its options has the design's key; the check is green on the design picked,
//                whose letter carries a small green check. Enter in the note does what the check does
// Both are the question's draft {choice, note}, shared with the questions sheet and saved as they change; nothing is
// sent from here. A question already sent shows what was sent and changes nothing. demo: the page that shows ?variant='s
// option as the whole screen, which a button left of the pencil opens in this window, question or none; without it there
// is no button. A single option has no name or letters, so a shown prototype, one option and no ?q=, has that button alone. A card with more than one prototype page, rounds and
// shown versions, gets a Round pill at the top left, which opens a sheet of them (the board's card prototypes.pages,
// board/prototype-rounds.mjs); a shown page finds its card there by its page. The question, its draft and the card come
// live from the board's page around this one (ui-questions.js pillBoard), so the first paint is whole. above: a page's own controls, put after
// its content.
(function () {
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const optionAt = (keys, current, step) => {
    const n = keys.length;
    return keys[((Math.max(0, keys.indexOf(current)) + step) % n + n) % n];
  };
  const startOption = (keys, wanted, initial) => (keys.includes(wanted) ? wanted : keys.includes(initial) ? initial : keys[0]);

  // The owner's last sent pick is the latest answer that chose an option; a note-only answer keeps the earlier pick.
  const pickedChoice = (question) => [...(question?.answers || [])].reverse().find((a) => a.choice)?.choice ?? null;
  // What the question holds, as the questions sheet shows it (ui-questions.js): once sent, what was sent, and locked;
  // else its draft over its last answer's pick or the overnight triage's suggestion. picked is an option's id or null.
  function heldOf(question, draft = {}) {
    const { isSent, lastSent, choiceOf, noteOf } = globalThis.BoardUI;
    if (!question) return { picked: null, note: '', locked: true };
    if (!isSent(question)) return { picked: choiceOf(question, draft), note: noteOf(question, draft), locked: false };
    const sent = lastSent(question);
    return { picked: sent?.choice ?? null, note: sent?.note ?? '', locked: true };
  }
  // The board the pill reads and writes (ui-questions.js pillBoard): the one the reader sheet put on this page's frame,
  // else, with no board around the page, one of its own, which load() fetches.
  function boardAround(site) {
    const around = /** @type {any} */ (window.frameElement)?.pillBoard;
    if (around) return around;
    const { pillBoard, questionDrafts } = globalThis.BoardUI;
    if (site) questionDrafts.use(site);
    let board = null;
    const own = Object.assign(pillBoard(site, { board: () => board, landed: () => Boolean(board) }), {
      async load() {
        if (!site) return;
        try { board = await (await fetch(site.url('api/board'), { cache: 'no-store' })).json(); } catch { return; }
        questionDrafts.take(board.drafts);
        own.changed();
      },
    });
    return own;
  }
  // [A device keeps the prototypes of active tasks](../../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
  // What a page opened from the device's copy stands for (ui-prototype.js keptViewer), which the reader sheet put on its
  // frame: that page has no URL of its own. undefined for a page the host served.
  const keptPage = () => /** @type {any} */ (window.frameElement)?.keptPage;
  // This page's URL, and a change to its search in place: change(searchParams).
  const pageURL = () => new URL(keptPage()?.url ?? location.href);
  function setPageURL(change) {
    const url = pageURL();
    change(url.searchParams);
    const kept = keptPage();
    if (kept) kept.url = url.href; else history.replaceState(null, '', url);
  }
  // In place of this page: framed in the board's reader sheet, the sheet closes, onto the questions sheet under it when
  // that shows the URL's question, else the shell shows the URL's view (app-reader.js reader-leave); framed in the app
  // shell, the shell shows it in place (board/public/shell.js AppShell.open); alone, the page loads it.
  function replaceWith(url) {
    const sheet = window.frameElement?.closest('.reader-sheet');
    if (sheet) { sheet.dispatchEvent(new sheet.ownerDocument.defaultView.CustomEvent('reader-leave', { detail: String(url) })); return; }
    let app = null;
    try { app = window.top !== window ? window.top.AppShell : null; } catch { app = null; }
    if (!app?.open?.(String(url))) location.replace(url);
  }

  const icon = (size, path, { filled = false, width = 2 } = {}) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const PENCIL = 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z';
  const CHECK = 'm5 12 5 5 9-10';
  const CORNERS = 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5';

  // The pill's inside: the name and the letters of several options, the full screen button where the page has a demo, and
  // the question's tools, when it has them. tools: null, or {picked, note, locked} as heldOf gives them with canPick,
  // whether the question offers the current design. message: a line in place of the question's tools. An empty string is
  // no pill at all.
  function pillHtml({ prototypeOptions, prototypeOption, demo = false, tools = null, noteOpen = false, message = '' }) {
    const keys = Object.keys(prototypeOptions);
    const label = prototypeOptions[prototypeOption];
    const several = keys.length > 1;
    const letter = (k) => {
      const picked = tools?.picked === k;
      return `<button type="button" class="ps-seg" data-ps="go" data-option="${esc(k)}" aria-pressed="${k === prototypeOption}" aria-label="${esc(k)}, ${esc(prototypeOptions[k])}${picked ? ', picked' : ''}">${esc(k)}${picked ? `<span class="ps-mark">${icon(11, CHECK, { width: 3.5 })}</span>` : ''}</button>`;
    };
    const tool = (ps, state, attrs, inside) => `<button type="button" class="ps-tool${state}" data-ps="${ps}" ${attrs}>${inside}</button>`;
    const parts = [];
    if (several) parts.push(`<div class="ps-segs"><span class="ps-glide"></span>${keys.map(letter).join('')}</div>`);
    const buttons = [];
    if (demo) {
      const opens = `Open ${label} full screen`;
      buttons.push(tool('demo', '', `aria-label="${esc(opens)}" title="${esc(opens)}"`, icon(20, CORNERS)));
    }
    if (tools) {
      const mine = tools.picked === prototypeOption;
      const written = Boolean(tools.note.trim());
      // A sent question's check only goes back, on any design.
      const does = tools.locked ? 'Back to the question' : mine ? 'Picked, back to the question' : tools.canPick ? `Pick ${label}` : 'The question doesn’t offer this design';
      buttons.push(
        tool('note', written ? ' ps-on' : '', `aria-expanded="${noteOpen}" aria-label="Note${written ? ', written' : ''}"${tools.locked && !written ? ' disabled' : ''}`, icon(20, PENCIL, { filled: written })),
        '<span class="ps-divider" aria-hidden="true"></span>',
        tool('check', mine ? ' ps-picked' : '', `aria-label="${esc(does)}" title="${esc(does)}"${!tools.locked && !tools.canPick ? ' disabled' : ''}`, icon(21, CHECK, { width: mine ? 3 : 2 })));
    }
    if (buttons.length) parts.push(`<div class="ps-tools">${buttons.join('')}</div>`);
    return `${several ? `<div class="ps-name">${esc(label)}</div>` : ''}${message ? `<div class="ps-name ps-message">${esc(message)}</div>` : ''}${parts.length ? `<div class="ps-row">${parts.join('')}</div>` : ''}`;
  }

  // A touch from start to end: 1 for a swipe left (the next option), -1 for a swipe right, 0 for anything else: under
  // 50px sideways, more down than across, or starting at the left edge, where the drawer's and the browser's swipes are.
  const swipeStep = (start, end) => {
    const dx = end.x - start.x;
    return start.x < 24 || Math.abs(dx) < 50 || Math.abs(end.y - start.y) * 2 > Math.abs(dx) ? 0 : dx < 0 ? 1 : -1;
  };

  // Where the pill sits: at, its centre as a share of the page's width (across) and its bottom edge's distance from the
  // nearer of the page's top and bottom, so it keeps its place through a turn or a resize, and a longer name grows it
  // upward while the letters stay put.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const START = { across: 0.5, edge: 'bottom', distance: 20 };
  const restOf = ({ left, top, width, height }, page) => {
    const edge = top + height / 2 > page.height / 2 ? 'bottom' : 'top';
    return { across: (left + width / 2) / page.width, edge, distance: edge === 'bottom' ? page.height - top - height : top + height };
  };
  // The place's corner for a pill of this size, moved just far enough to be whole within room, {left, top, right, bottom}.
  const cornerOf = (at, { width, height }, page, room) => ({
    left: clamp(at.across * page.width - width / 2, room.left, room.right - width),
    top: clamp((at.edge === 'bottom' ? page.height - at.distance : at.distance) - height, room.top, room.bottom - height),
  });
  // The note's corner beside the pill, on a side that has room for it: above, below, then left or right.
  function noteCorner(pill, note, room, gap = 8) {
    const above = pill.top - room.top;
    const below = room.bottom - pill.top - pill.height;
    const left = clamp(pill.left + pill.width / 2 - note.width / 2, room.left, room.right - note.width);
    if (above >= note.height + gap) return { left, top: pill.top - note.height - gap };
    if (below >= note.height + gap) return { left, top: pill.top + pill.height + gap };
    const top = clamp(pill.top + pill.height / 2 - note.height / 2, room.top, room.bottom - note.height);
    if (pill.left - room.left >= note.width + gap) return { left: pill.left - note.width - gap, top };
    if (room.right - pill.left - pill.width >= note.width + gap) return { left: pill.left + pill.width + gap, top };
    return { left, top: above > below ? room.top : room.bottom - note.height };
  }
  // A frame's place in the page around it, {left, top}, and the boxes there that cut it off, all as if nothing were
  // sliding: the reader sheet moves by a transform as it opens or is swiped.
  function frameIn(frame) {
    const boxes = [];
    // Nothing around a fixed box, such as the sheet, cuts it off.
    for (let el = frame; el && el !== el.ownerDocument.body; el = getComputedStyle(el).position === 'fixed' ? null : el.parentElement) boxes.unshift(el);
    const cuts = [];
    let [x, y] = [0, 0];
    let at = { left: 0, top: 0 };
    for (const el of boxes) {
      const { transform, overflow } = getComputedStyle(el);
      const slid = new DOMMatrixReadOnly(transform);
      x += slid.e;
      y += slid.f;
      const r = el.getBoundingClientRect();
      at = { left: r.left - x, top: r.top - y };
      if (overflow !== 'visible') cuts.push({ ...at, right: r.right - x, bottom: r.bottom - y });
    }
    return { at, cuts };
  }
  // The part of this page the owner can see, {left, top, right, bottom}: what the frames around it, the boxes holding
  // those and the outermost page's visual viewport leave of it. Only that viewport knows of a phone's keyboard, the
  // browser's bar and a zoom.
  function inView() {
    let win = window;
    let [x, y] = [0, 0];
    const seen = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    const cut = (box) => {
      seen.left = Math.max(seen.left, box.left - x);
      seen.top = Math.max(seen.top, box.top - y);
      seen.right = Math.min(seen.right, box.right - x);
      seen.bottom = Math.min(seen.bottom, box.bottom - y);
    };
    while (win.frameElement) {
      const { at, cuts } = frameIn(win.frameElement);
      x += at.left;
      y += at.top;
      cuts.forEach(cut);
      win = win.frameElement.ownerDocument.defaultView;
      if (win.frameElement) cut({ left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight });
    }
    const { left, top } = globalThis.BoardUI.viewCorner(win);
    cut({ left, top, right: left + win.visualViewport.width, bottom: top + globalThis.BoardUI.viewHeight(win) });
    return seen;
  }
  // Runs fn as what inView reads changes: a zoom, the browser's bar, the keyboard, or a scroll or resize of a page
  // around this one. Those pages outlive this one, so its listeners go as it does.
  function onViewChange(fn) {
    const watch = () => {
      const gone = new AbortController();
      const on = (target) => { for (const type of ['resize', 'scroll']) target.addEventListener(type, fn, { capture: true, passive: true, signal: gone.signal }); };
      let win = window;
      while (win.frameElement) { win = win.frameElement.ownerDocument.defaultView; on(win); }
      on(win.visualViewport);
      window.addEventListener('pagehide', () => gone.abort(), { once: true });
    };
    watch();
    // Back out of the browser's page cache.
    window.addEventListener('pageshow', (e) => { if (e.persisted) { watch(); fn(); } });
  }

  const CSS = `
body > header.top { display:none; }
/* page.css sets --app-bottom on a phone for the bar the header becomes; hidden here, it leaves nothing to clear. */
:root { --app-bottom:0px !important; }
main.proto-main { padding-top:calc(60px + env(safe-area-inset-top)); }
.ps-top { position:fixed; left:10px; right:10px; top:calc(10px + env(safe-area-inset-top)); z-index:31; display:flex; justify-content:space-between;
  align-items:flex-start; pointer-events:none; font:600 var(--size-control) -apple-system, system-ui, sans-serif; }
.ps-top > * { pointer-events:auto; }
.ps-chip, .ps-close { color:#fff; background:#000a; border:1px solid #fff4; -webkit-backdrop-filter:blur(12px); backdrop-filter:blur(12px); font:inherit; cursor:pointer; }
.ps-chip { border-radius:var(--radius-pill); padding:0 14px; min-height:40px; }
.ps-close { margin-left:auto; width:40px; height:40px; border-radius:var(--radius-round); font-size:var(--size-icon); line-height:1; }
.ps-sheet { position:fixed; left:0; right:0; bottom:0; z-index:32; padding:14px 16px calc(22px + env(safe-area-inset-bottom)); border-radius:var(--radius-xl) var(--radius-xl) 0 0;
  background:#26262c; color:#fff; box-shadow:0 -8px 30px #0009; }
.ps-sheet h3 { margin:0 0 8px; font-size:var(--size-body); }
.ps-sheet button { display:flex; justify-content:space-between; gap:12px; width:100%; border:0; border-top:1px solid #fff2; background:transparent; color:#fff;
  padding:12px 2px; font:inherit; font-weight:500; text-align:left; cursor:pointer; }
.ps-sheet button span + span { opacity:.7; }
/* The page's own size, its padding what the pill keeps clear of: the edges and the phone's safe areas. */
.ps-switch { position:fixed; inset:0; z-index:30; pointer-events:none; box-sizing:border-box; padding:calc(8px + env(safe-area-inset-top)) calc(8px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(8px + env(safe-area-inset-left)); }
.ps-pill { position:absolute; left:0; top:0; width:max-content; max-width:calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)); box-sizing:border-box; display:flex; flex-direction:column; gap:3px;
  pointer-events:auto; touch-action:none; cursor:grab; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none;
  padding:5px; border-radius:var(--radius-xl); color:var(--text); font:600 var(--size-body)/1.2 -apple-system, system-ui, sans-serif;
  /* Nearly opaque, so the pill keeps its own theme over any design. */
  background:color-mix(in srgb, var(--panel) 93%, transparent); -webkit-backdrop-filter:blur(22px) saturate(1.8); backdrop-filter:blur(22px) saturate(1.8);
  border:1px solid color-mix(in srgb, var(--text) 18%, transparent); box-shadow:0 12px 36px rgba(0,0,0,.34), 0 0 0 1px rgba(0,0,0,.16), inset 0 1px 0 rgba(255,255,255,.14); }
/* The design is a frame, which takes a mouse move that leaves the pill whatever setPointerCapture asked for. While the
   mouse is on the pill or holds it, the layer covers the design, so a drag's moves all come here. A touch stays with what
   it started on, and its hover outlives it, so it covers nothing. */
@media (hover: hover) and (pointer: fine) { .ps-switch:has(.ps-pill:hover, .ps-pill:active) { pointer-events:auto; } }
.ps-pill:empty { display:none; }
.ps-pill.ps-moving, .ps-pill.ps-moving button { cursor:grabbing; }
.ps-name { contain:inline-size; min-width:200px; box-sizing:border-box; padding:4px 14px 2px; text-align:center; font-size:var(--size-control); font-weight:650; line-height:1.3; overflow-wrap:anywhere; }
.ps-row { display:flex; align-items:center; gap:2px; min-width:0; }
.ps-pill button { flex:none; box-sizing:border-box; min-width:44px; min-height:44px; margin:0; padding:0 6px; display:flex; align-items:center; justify-content:center; border:0; border-radius:var(--radius-pill);
  background:transparent; color:inherit; box-shadow:none; font:inherit; cursor:pointer; -webkit-tap-highlight-color:transparent; }
.ps-pill button:disabled { opacity:.4; cursor:inherit; }
.ps-pill button.ps-on:disabled { opacity:.8; }
.ps-pill button:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.ps-pill svg { display:block; }
.ps-segs { position:relative; display:flex; flex:1 0 auto; border-radius:var(--radius-xl); background:color-mix(in srgb, var(--text) 9%, transparent); }
.ps-pill .ps-seg { position:relative; flex:1 0 auto; }
.ps-pill .ps-seg[aria-pressed="true"] { font-weight:800; }
.ps-glide { position:absolute; top:0; left:0; border-radius:var(--radius-pill); pointer-events:none; background:var(--panel); box-shadow:0 0 0 1px color-mix(in srgb, var(--text) 26%, transparent), 0 1px 8px rgba(0,0,0,.22);
  transition:transform .28s cubic-bezier(.3,.8,.3,1), width .28s cubic-bezier(.3,.8,.3,1); }
.ps-mark { position:absolute; top:3px; right:3px; color:var(--color-success); }
.ps-tools { display:flex; align-items:center; justify-content:center; gap:2px; }
.ps-pill .ps-on { color:var(--accent); }
.ps-pill .ps-picked { color:var(--color-success); }
.ps-pill .ps-tool[aria-expanded="true"] { background:color-mix(in srgb, var(--text) 10%, transparent); }
.ps-divider { flex:none; width:1px; height:22px; margin:0 3px; background:color-mix(in srgb, var(--text) 22%, transparent); }
/* Too wide for one row: the letters, on as many lines as they need, then the tools. */
.ps-stacked .ps-row { flex-direction:column; align-items:stretch; }
.ps-stacked .ps-segs { flex-wrap:wrap; }
.ps-note { position:absolute; left:0; top:0; width:320px; max-width:calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)); box-sizing:border-box; pointer-events:auto; padding:6px; border-radius:var(--radius-xl);
  background:var(--panel); border:1px solid color-mix(in srgb, var(--text) 16%, transparent); box-shadow:0 10px 34px rgba(0,0,0,.3); }
.ps-note[hidden] { display:none; }
.ps-note .ps-text { display:block; box-sizing:border-box; width:100%; height:76px; margin:0; padding:8px 10px; resize:none; border:0; outline:0; border-radius:calc(var(--radius-xl) - 6px); background:transparent; color:var(--text);
  font:400 var(--size-field)/1.4 -apple-system, system-ui, sans-serif; }
.ps-say { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
@media (min-width: 900px) { .ps-pill .ps-seg { min-width:56px; } }
@media (prefers-color-scheme: dark) {
  .ps-pill { background:color-mix(in srgb, #1c1c21 93%, transparent); border-color:rgba(255,255,255,.2); }
  .ps-note { background:#1c1c21; }
  .ps-glide { background:#45454f; }
}
@media (prefers-reduced-motion: reduce) { .ps-glide { transition:none; } }
.ps-in-sheet main.proto-main { padding-top:0; }
.ps-in-sheet .ps-top { display:none; }`;

  const typing = (el) => Boolean(el?.closest?.('input, select, textarea, [contenteditable]:not([contenteditable="false"])'));
  // A touchstart's {x, y}, where a swipe can start: one finger, not in a field, the pill or the sheet of pages, nor in a
  // box that scrolls sideways, whose swipe is its own scroll; else null.
  function swipeStart(e) {
    const t = e.touches[0];
    const scrolls = (el) => el && el !== document.body && (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX) ? true : scrolls(el.parentElement));
    return e.touches.length === 1 && !typing(e.target) && !e.target.closest?.('.ps-sheet, .ps-switch') && !scrolls(e.target) ? { x: t.clientX, y: t.clientY } : null;
  }

  // Lets the pill be dragged by any part of it, past a few pixels, so a tap never moves it. move(dx, dy) runs with how far
  // it is from where the finger or mouse went down, and drop() once it is let go. → {click(e)}, true for the click a drag
  // ends in, which counts for nothing.
  function draggable(pill, { start, move, drop }) {
    let drag = null;
    let dragged = false;
    pill.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      dragged = false;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, slop: e.pointerType === 'mouse' ? 4 : 9, moving: false };
      // The moves that leave the pill, over its layer (.ps-switch in CSS), stay the pill's. Held by the button pressed, a
      // plain tap's click is still that button's.
      (e.target.closest('button') || pill).setPointerCapture(e.pointerId);
    });
    pill.addEventListener('pointermove', (e) => {
      if (e.pointerId !== drag?.id) return;
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      if (!drag.moving) {
        if (Math.hypot(dx, dy) < drag.slop) return;
        drag.moving = true;
        // From here on the pill itself holds the pointer, since a repaint replaces its buttons.
        pill.setPointerCapture(e.pointerId);
        pill.classList.add('ps-moving');
        start();
      }
      move(dx, dy);
    });
    const end = (e) => {
      if (e.pointerId !== drag?.id) return;
      dragged = drag.moving;
      drag = null;
      if (!dragged) return;
      pill.classList.remove('ps-moving');
      drop();
    };
    pill.addEventListener('pointerup', end);
    pill.addEventListener('pointercancel', end);
    // The reader sheet this page is framed in drags by a touch in the page (ui-sheet.js swipeToDismiss): not by the pill's.
    pill.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    // A key's click has no detail, and no press before it.
    return { click: (e) => { const after = dragged && e.detail > 0; dragged = false; return after; } };
  }

  function mount({ prototypeOptions, initial, render, demo = null, above = null }) {
    const keys = Object.keys(prototypeOptions);
    // A single option, a shown prototype's, has nothing to switch to.
    const single = keys.length < 2;
    const params = pageURL().searchParams;
    const qid = params.get('q');
    // The page in the card's list of prototype pages: its question's round, else the shown version's prototype-<topic>.html.
    const here = qid || pageURL().pathname.split('/').pop();
    const site = globalThis.ClaudeSite;
    const around = boardAround(site);
    if (!document.getElementById('ps-style')) document.head.insertAdjacentHTML('beforeend', `<style id="ps-style">${CSS}</style>`);
    // Framed in the board's reader sheet (app-reader.js openPage), whose header holds the ✕ and the Round pill.
    if (window.frameElement?.closest('.reader-sheet')) document.documentElement.classList.add('ps-in-sheet');
    // This page's file, by which the board keeps the design it last showed: what the owner switches to, and what a link
    // that opened it in the sheet named.
    const file = pageURL().pathname.split('/').pop();
    const named = keys.includes(params.get('variant'));
    let prototypeOption = startOption(keys, params.get('variant'), startOption(keys, around.shown(file), initial));
    if (named && !single && !around.load) around.show(file, prototypeOption);
    // Whether the design last shown is still to come from the server, a saved copy of the board being behind.
    let awaited = !named && !around.landed();
    let question = null;
    let message = '';
    // A push opened this page (board/store.mjs pushUrl). Read once and dropped from the URL, so a reload stays on the
    // page; only the first load sends an already-picked question on to its card's thread.
    let fromPush = params.get('from') === 'push';
    if (fromPush) setPageURL((asked) => asked.delete('from'));

    if (above) document.body.append(above);
    const layer = document.createElement('div');
    layer.className = 'ps-switch';
    layer.innerHTML = `<div class="ps-pill" role="toolbar" aria-label="Prototype"></div><div class="ps-note" hidden><textarea class="ps-text" maxlength="${globalThis.BoardDraftBox.CAP}" placeholder="Note" aria-label="Note"></textarea></div><span class="ps-say" role="status"></span>`;
    document.body.append(layer);
    const pill = /** @type {HTMLElement} */ (layer.querySelector('.ps-pill'));
    const note = /** @type {HTMLElement} */ (layer.querySelector('.ps-note'));
    const text = /** @type {HTMLTextAreaElement} */ (layer.querySelector('.ps-text'));
    const say = (words) => { layer.querySelector('.ps-say').textContent = words; };
    // The ✕ and, on a card with other rounds or versions, the Round pill and its sheet. boardCard: the board's card the question is on.
    const top = document.createElement('div');
    top.className = 'ps-top';
    document.body.append(top);
    let boardCard = null;
    let sheet = false;
    // The HTML last drawn in the top row and the pill, each drawn only when it differs, so a change on the board never
    // replaces a button under a finger.
    let topDrawn = null;
    let pillDrawn = null;
    const paintTop = () => {
      const pages = boardCard?.prototypes?.pages;
      const { pagePill, pageSheet } = globalThis.BoardUI;
      const html = `${pagePill(pages, here)}<button type="button" class="ps-close" data-ps-top="close" aria-label="Close">✕</button>${sheet && pages ? pageSheet({ ref: boardCard.ref, pages, here }) : ''}`;
      if (html !== topDrawn) top.innerHTML = topDrawn = html;
    };

    const held = () => heldOf(question, qid ? around.draft(qid) : {});
    // Whether the question offers the design on screen, so it can be picked.
    const offered = () => Boolean(question?.options?.some((o) => o.id === prototypeOption));
    let at = START;
    const pageSize = () => ({ width: layer.clientWidth, height: layer.clientHeight });
    const boxOf = (el) => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    function room() {
      const { width, height } = pageSize();
      const clear = getComputedStyle(layer);
      const [t, r, b, l] = [clear.paddingTop, clear.paddingRight, clear.paddingBottom, clear.paddingLeft].map(parseFloat);
      const view = inView();
      // The pill is placed from the layer's corner, which an iPhone's rectangles put above the view it has slid.
      const from = layer.getBoundingClientRect();
      return { left: Math.max(l, view.left - from.left + 8), right: Math.min(width - r, view.right - from.left - 8),
        top: Math.max(t, view.top - from.top + 8), bottom: Math.min(height - b, view.bottom - from.top - 8) };
    }
    function put(el, { left, top }) { el.style.left = `${left}px`; el.style.top = `${top}px`; }
    function putPill(corner) {
      put(pill, corner);
      if (!note.hidden) put(note, noteCorner(boxOf(pill), boxOf(note), room()));
    }
    function place() {
      const row = pill.querySelector('.ps-row');
      pill.classList.remove('ps-stacked');
      if (row && row.scrollWidth > row.clientWidth) pill.classList.add('ps-stacked');
      putPill(cornerOf(at, boxOf(pill), pageSize(), room()));
      glide();
    }
    // The current letter's highlight slides from where it last was.
    let glided = null;
    function glide() {
      const on = /** @type {HTMLElement} */ (pill.querySelector('.ps-seg[aria-pressed="true"]'));
      if (!on) return;
      const el = /** @type {HTMLElement} */ (pill.querySelector('.ps-glide'));
      const to = boxOf(on);
      // Placed again with the letters as they were: a slide under way runs on.
      if (el.style.width && Object.keys(to).every((k) => to[k] === glided[k])) return;
      const move = (box) => { Object.assign(el.style, { width: `${box.width}px`, height: `${box.height}px`, transform: `translate(${box.left}px, ${box.top}px)` }); };
      el.style.transition = 'none';
      move(glided || to);
      void el.offsetWidth;
      el.style.transition = '';
      move(to);
      glided = to;
    }
    function paint() {
      const now = held();
      const tools = qid && !message ? { ...now, canPick: offered() } : null;
      const html = pillHtml({ prototypeOptions, prototypeOption, demo: Boolean(demo), tools, noteOpen: !note.hidden, message });
      if (html !== pillDrawn) {
        // Painting replaces the buttons, so the one in focus is found again.
        const { ps, option: letter } = pill.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset : { ps: null, option: null };
        pill.innerHTML = pillDrawn = html;
        if (ps) [...pill.querySelectorAll('button')].find((b) => b.dataset.ps === ps && b.dataset.option === letter)?.focus({ preventScroll: true });
      }
      if (text.value !== now.note) text.value = now.note;
      text.readOnly = now.locked;
      place();
    }
    function go(next) {
      prototypeOption = next;
      setPageURL((asked) => asked.set('variant', next));
      paint();
      render(next);
    }
    function switchTo(next) {
      if (next === prototypeOption) return;
      awaited = false;
      around.show(file, next);
      go(next);
      say(`${next}, ${prototypeOptions[next]}`);
    }

    // Reads the question and its card off the board: before the first paint, and after each change to the board. A
    // resolved question is left out of it and named only by its topic
    // ([The board download leaves out resolved questions](../../docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md)),
    // so that one is fetched, the pill keeping what it shows until it comes.
    let fetching = false;
    function read() {
      const board = around.board();
      if (!board) return;
      if (!qid) {
        // A shown prototype asks nothing: only its card, for the Round pill.
        boardCard = board.items.find((i) => i.prototypes?.pages?.some((p) => p.shown && p.url === here)) || null;
        return;
      }
      const topic = board.ownerTopics.find((t) => t.questions.includes(qid));
      const open = board.owner.find((q) => q.id === qid);
      boardCard = topic && board.items.find((i) => i.questions?.topic === topic.id) || null;
      if (open) found(open);
      else if (topic) findResolved(topic.id);
      else if (around.landed()) found(null);
    }
    // q: the question, or null when it is gone.
    function found(q) {
      question = q;
      message = q ? '' : 'This prototype’s question is gone, so there is nothing to pick.';
      const picked = fromPush && pickedChoice(q);
      if (picked || around.landed()) fromPush = false;
      if (!picked) return;
      const card = /^item:(.+)$/.exec(q.topic || '')?.[1];
      replaceWith(site.url(card ? `#selectedCard=${encodeURIComponent(card)}` : 'questions.html'));
    }
    async function findResolved(topic) {
      if (fetching || question?.state === 'resolved') return;
      fetching = true;
      try {
        const q = (await around.resolved(topic)).find((x) => x.id === qid) || null;
        // Asked again meanwhile, it is back on the board.
        if (!around.board().owner.some((x) => x.id === qid) && (q || around.landed())) found(q);
      } catch { /* keep the last question shown: the board's next change asks again */ }
      fetching = false;
      paint();
    }
    function openOnLast() {
      if (!awaited) return;
      awaited = !around.landed();
      const last = around.shown(file);
      if (keys.includes(last) && last !== prototypeOption) go(last);
    }
    around.changed = () => { read(); paintTop(); paint(); openOnLast(); };

    // What the check and the note change, saved after a pause (ui-questions.js questionDrafts).
    function change(part) {
      around.write(qid, { ...around.draft(qid), ...part });
      paint();
    }
    function back() {
      around.save();
      replaceWith(site.url(`questions.html#${encodeURIComponent(qid)}`));
    }
    // The check, and Enter in the note: a sent question has nothing to pick, and a design the question doesn't offer
    // can't be, which a key would get past the button's disabled.
    function check() {
      if (!held().locked) {
        if (!offered()) return;
        change({ choice: prototypeOption });
      }
      back();
    }
    // [A prototype opens full screen from its pill](../../docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md)
    // The option on screen in place of the whole app, a history entry of its own, so back returns here.
    function openDemo() {
      const url = new URL(demo, pageURL());
      url.searchParams.set('variant', prototypeOption);
      window.top.location.assign(url.href);
    }
    function openNote(open) {
      note.hidden = !open;
      paint();
      if (open && !text.readOnly) text.focus({ preventScroll: true });
    }
    text.addEventListener('input', () => change({ note: text.value }));
    text.addEventListener('keydown', (e) => {
      if (globalThis.BoardUI.sendNth(e) !== 0) return;
      e.preventDefault();
      check();
    });
    // A tap on the design, which is a frame, closes the note: the page only sees its focus go there.
    window.addEventListener('blur', () => { if (!note.hidden && document.activeElement?.tagName === 'IFRAME') openNote(false); });

    let from = null;
    const drag = draggable(pill, {
      start() { from = boxOf(pill); },
      move(dx, dy) {
        const inside = room();
        const corner = { left: clamp(from.left + dx, inside.left, inside.right - from.width), top: clamp(from.top + dy, inside.top, inside.bottom - from.height) };
        // Its place from here on, so a repaint mid-drag leaves it under the finger.
        at = restOf({ ...from, ...corner }, pageSize());
        putPill(corner);
      },
      drop: place,
    });
    pill.addEventListener('click', (e) => {
      if (drag.click(e)) return;
      const button = e.target.closest('[data-ps]');
      const act = button?.dataset.ps;
      if (act === 'go') switchTo(button.dataset.option);
      else if (act === 'demo') openDemo();
      else if (act === 'note') openNote(note.hidden);
      else if (act === 'check') check();
    });
    new ResizeObserver(place).observe(layer);
    onViewChange(place);
    // ✕ follows the hidden header's back arrow, so it goes where back goes (ui-page-header.js backStep).
    top.addEventListener('click', (e) => {
      const page = e.target.closest('[data-ps-page]')?.dataset.psPage;
      if (page) { replaceWith(site.url(page)); return; }
      const act = e.target.closest('[data-ps-top]')?.dataset.psTop;
      if (act === 'close') document.querySelector('header.top a.back').click();
      else if (act === 'pages') { sheet = !sheet; paintTop(); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !note.hidden) { openNote(false); pill.querySelector('[data-ps="note"]')?.focus({ preventScroll: true }); return; }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && !single) switchTo(optionAt(keys, prototypeOption,-1));
      else if (e.key === 'ArrowRight' && !single) switchTo(optionAt(keys, prototypeOption,1));
      else if (e.key === 'Escape' && sheet) { sheet = false; paintTop(); }
    });
    let touch = null;
    document.addEventListener('touchstart', (e) => { touch = swipeStart(e); }, { passive: true });
    document.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      const step = touch && t ? swipeStep(touch, { x: t.clientX, y: t.clientY }) : 0;
      touch = null;
      if (step && !single) switchTo(optionAt(keys, prototypeOption,step));
    }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) around.save(); else around.load?.(); });
    window.addEventListener('pagehide', () => around.save());

    read();
    paintTop();
    go(prototypeOption);
    around.load?.();
    return { prototypeOptions: keys, get prototypeOption() { return prototypeOption; }, go: switchTo };
  }

  globalThis.PrototypeSwitcher = { optionAt, startOption, pickedChoice, heldOf, pillHtml, restOf, cornerOf, noteCorner, swipeStep, swipeStart, typing, keptPage, mount };
})();
