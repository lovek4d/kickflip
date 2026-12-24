// The full-bleed prototype viewer's controls (docs/adr/2026-10-29-1639-prototypes-come-on-request.md,
// docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md,
// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md,
// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md,
// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md).
// Load it with a relative src after claude.js, on a page whose header leads with the back arrow, then call
//   const sw = PrototypeSwitcher.mount({ takes: { A: 'Name', … }, initial: 'A', render(take) {…}, above: el? })
// render runs at mount and on each switch; sw.take is the current key. The page's header is hidden: a ✕ at the top
// right goes back as its back arrow does. Framed in the board's reader sheet, the sheet's header takes the ✕'s and the
// Round pill's place. The selector is a pill floating over the design, which drags anywhere on the page by any part of
// it: the current take's name over a letter per take. ←/→ and a sideways swipe switch too, unless a field has focus,
// and the take stays in ?variant=. With ?q=<owner question id> the pill also holds three tools for that question:
//   the heart    likes the take, or clears the like: the question's pick, when an option's id equals the take's key
//   the pencil   opens the note, and is filled while the note has words
//   the check    goes back to the question, whose Send sends both
// Both are the question's draft {choice, note}, shared with the questions sheet and saved as they change; nothing is
// sent from here. A question already sent shows what was sent and changes nothing. A single take has no name or
// letters, so a shown prototype, one take and no ?q=, has no pill. A card with more than one prototype, rounds and shown
// ones, gets a Round pill at the top left, which opens a sheet of them (/api/board's card prototypes.rounds,
// board/prototype-rounds.mjs); a shown page finds its card there by its page. above: a page's own controls, put after
// its content.
(function () {
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const takeAt = (keys, current, step) => {
    const n = keys.length;
    return keys[((Math.max(0, keys.indexOf(current)) + step) % n + n) % n];
  };
  const startTake = (keys, wanted, initial) => (keys.includes(wanted) ? wanted : keys.includes(initial) ? initial : keys[0]);

  // The owner's last sent pick is the latest answer that chose an option; a note-only answer keeps the earlier pick.
  const pickedChoice = (question) => [...(question?.answers || [])].reverse().find((a) => a.choice)?.choice ?? null;
  // What the question holds, as the questions sheet shows it (ui-questions.js): once sent, what was sent, and locked;
  // else its draft over its last answer's pick or the overnight triage's suggestion. liked is an option's id or null.
  function heldOf(question, draft = {}) {
    const { isSent, lastSent, choiceOf, noteOf } = globalThis.BoardUI;
    if (!question) return { liked: null, note: '', locked: true };
    if (!isSent(question)) return { liked: choiceOf(question, draft), note: noteOf(question, draft), locked: false };
    const sent = lastSent(question);
    return { liked: sent?.choice ?? null, note: sent?.note ?? '', locked: true };
  }
  // The question's unsent {choice, note} is the board's draft q:<id>, the questions sheet's too (ui-questions.js questionDrafts).
  const readDraft = (qid) => globalThis.BoardUI.getDraft(qid);
  const writeDraft = (qid, draft) => globalThis.BoardUI.setDraft(qid, draft);
  // In place of this page: framed in the board's reader sheet, the sheet closes, onto the questions sheet under it when
  // that shows the URL's question, else the shell shows the URL's view (app-reader.js reader-leave); framed in the app
  // shell, the shell shows it in place (board/public/shell.js AppShell.open); alone, the page loads it.
  function replaceWith(url) {
    const sheet = window.frameElement?.closest('.reader-sheet');
    if (sheet) { sheet.dispatchEvent(new sheet.ownerDocument.defaultView.CustomEvent('reader-leave', { detail: String(url) })); return; }
    let app = null;
    try { app = window.top !== window ? window.top.AppShell : null; } catch { app = null; }
    if (!app?.open?.(String(url), { replace: true })) location.replace(url);
  }

  const icon = (size, path, filled = false) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const HEART = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z';
  const PENCIL = 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z';
  const CHECK = 'm5 12 5 5 9-10';

  // The pill's inside: the name and the letters of several takes, and the question's tools, when it has them. tools:
  // null, or {liked, note, locked} as heldOf gives them with canLike, whether the take is one of the question's options.
  // message: a line in place of the tools. An empty string is no pill at all.
  function pillHtml({ takes, take, tools = null, noteOpen = false, message = '' }) {
    const keys = Object.keys(takes);
    const several = keys.length > 1;
    const letter = (k) => {
      const liked = tools?.liked === k;
      return `<button type="button" class="ps-seg" data-ps="go" data-take="${esc(k)}" aria-pressed="${k === take}" aria-label="${esc(k)}, ${esc(takes[k])}${liked ? ', liked' : ''}">${esc(k)}${liked ? `<span class="ps-liked">${icon(11, HEART, true)}</span>` : ''}</button>`;
    };
    const tool = (ps, on, attrs, inside) => `<button type="button" class="ps-tool${on ? ' ps-on' : ''}" data-ps="${ps}" ${attrs}>${inside}</button>`;
    const parts = [];
    if (several) parts.push(`<div class="ps-segs"><span class="ps-glide"></span>${keys.map(letter).join('')}</div>`);
    if (tools) {
      const liked = tools.liked === take;
      const written = Boolean(tools.note.trim());
      parts.push(`<div class="ps-tools">${tool('like', liked, `aria-pressed="${liked}" aria-label="Like ${esc(takes[take])}"${tools.locked || !tools.canLike ? ' disabled' : ''}`, icon(20, HEART, liked))}${
        tool('note', written, `aria-expanded="${noteOpen}" aria-label="Note${written ? ', written' : ''}"${tools.locked && !written ? ' disabled' : ''}`, icon(20, PENCIL, written))}<span class="ps-divider" aria-hidden="true"></span>${
        tool('back', false, 'aria-label="Back to the question" title="Back to the question"', icon(21, CHECK))}</div>`);
    }
    return `${several ? `<div class="ps-name">${esc(takes[take])}</div>` : ''}${message ? `<div class="ps-name ps-message">${esc(message)}</div>` : ''}${parts.length ? `<div class="ps-row">${parts.join('')}</div>` : ''}`;
  }

  // A touch from start to end: 1 for a swipe left (the next take), -1 for a swipe right, 0 for anything else: under
  // 50px sideways, more down than across, or starting at the left edge, where the drawer's and the browser's swipes are.
  const swipeStep = (start, end) => {
    const dx = end.x - start.x;
    return start.x < 24 || Math.abs(dx) < 50 || Math.abs(end.y - start.y) * 2 > Math.abs(dx) ? 0 : dx < 0 ? 1 : -1;
  };

  // Where the pill sits: at, its centre as a share of the page's width (across) and its distance from the nearer of the
  // top and bottom edges, so it keeps its place through a turn or a resize and grows away from that edge.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const START = { across: 0.5, edge: 'bottom', distance: 20 };
  const restOf = ({ left, top, width, height }, page) => {
    const edge = top + height / 2 > page.height / 2 ? 'bottom' : 'top';
    return { across: (left + width / 2) / page.width, edge, distance: edge === 'bottom' ? page.height - top - height : top };
  };
  // The place's corner for a pill of this size, whole within room, {left, top, right, bottom}.
  const cornerOf = (at, { width, height }, page, room) => ({
    left: clamp(at.across * page.width - width / 2, room.left, room.right - width),
    top: clamp(at.edge === 'bottom' ? page.height - at.distance - height : at.distance, room.top, room.bottom - height),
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
  // The part of this page a phone's keyboard leaves in view, {top, bottom}: only the outermost page's visual viewport
  // knows of the keyboard, so a framed page works out its own share from where its frames stand.
  function inView() {
    let win = window;
    let down = 0;
    while (win.frameElement) { down += win.frameElement.getBoundingClientRect().top; win = win.frameElement.ownerDocument.defaultView; }
    const view = win.visualViewport;
    return { view, top: view.offsetTop - down, bottom: view.offsetTop + view.height - down };
  }

  const CSS = `
body > header.top { display:none; }
/* page.css sets --app-bottom on a phone for the bar the header becomes; hidden here, it leaves nothing to clear. */
:root { --app-bottom:0px !important; }
main.proto-main { padding-top:calc(60px + env(safe-area-inset-top)); }
.ps-top { position:fixed; left:10px; right:10px; top:calc(10px + env(safe-area-inset-top)); z-index:31; display:flex; justify-content:space-between;
  align-items:flex-start; pointer-events:none; font:600 13px -apple-system, system-ui, sans-serif; }
.ps-top > * { pointer-events:auto; }
.ps-pending { visibility:hidden; }
.ps-chip, .ps-close { color:#fff; background:#000a; border:1px solid #fff4; -webkit-backdrop-filter:blur(12px); backdrop-filter:blur(12px); font:inherit; cursor:pointer; }
.ps-chip { border-radius:999px; padding:0 14px; min-height:40px; }
.ps-close { margin-left:auto; width:40px; height:40px; border-radius:50%; font-size:17px; line-height:1; }
.ps-sheet { position:fixed; left:0; right:0; bottom:0; z-index:32; padding:14px 16px calc(22px + env(safe-area-inset-bottom)); border-radius:18px 18px 0 0;
  background:#26262c; color:#fff; box-shadow:0 -8px 30px #0009; }
.ps-sheet h3 { margin:0 0 8px; font-size:14px; }
.ps-sheet button { display:flex; justify-content:space-between; gap:12px; width:100%; border:0; border-top:1px solid #fff2; background:transparent; color:#fff;
  padding:12px 2px; font:inherit; font-weight:500; text-align:left; cursor:pointer; }
.ps-sheet button span + span { opacity:.7; }
/* The page's own size, its padding what the pill keeps clear of: the edges and the phone's safe areas. */
.ps-switch { position:fixed; inset:0; z-index:30; pointer-events:none; box-sizing:border-box; padding:calc(8px + env(safe-area-inset-top)) calc(8px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(8px + env(safe-area-inset-left)); }
.ps-pill { position:absolute; left:0; top:0; width:max-content; max-width:calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)); box-sizing:border-box; display:flex; flex-direction:column; gap:3px;
  pointer-events:auto; touch-action:none; cursor:grab; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none;
  padding:5px; border-radius:30px; color:var(--text); font:600 15px/1.2 -apple-system, system-ui, sans-serif;
  /* Nearly opaque, so the pill keeps its own theme over any design. */
  background:color-mix(in srgb, var(--panel) 93%, transparent); -webkit-backdrop-filter:blur(22px) saturate(1.8); backdrop-filter:blur(22px) saturate(1.8);
  border:1px solid color-mix(in srgb, var(--text) 18%, transparent); box-shadow:0 12px 36px rgba(0,0,0,.34), 0 0 0 1px rgba(0,0,0,.16), inset 0 1px 0 rgba(255,255,255,.14); }
/* The design is a frame, which takes a mouse move that leaves the pill whatever setPointerCapture asked for. While the
   mouse is on the pill or holds it, the layer covers the design, so a drag's moves all come here. A touch stays with what
   it started on, and its hover outlives it, so it covers nothing. */
@media (hover: hover) and (pointer: fine) { .ps-switch:has(.ps-pill:hover, .ps-pill:active) { pointer-events:auto; } }
.ps-pill:empty { display:none; }
.ps-pill.ps-moving, .ps-pill.ps-moving button { cursor:grabbing; }
/* In the page's top half the name goes last, so the letters stay put when a long one wraps. */
.ps-pill.ps-at-top .ps-name { order:1; }
.ps-name { contain:inline-size; min-width:200px; box-sizing:border-box; padding:4px 14px 2px; text-align:center; font-size:13px; font-weight:650; line-height:1.3; overflow-wrap:anywhere; }
.ps-row { display:flex; align-items:center; gap:2px; min-width:0; }
.ps-pill button { flex:none; box-sizing:border-box; min-width:44px; min-height:44px; margin:0; padding:0 6px; display:flex; align-items:center; justify-content:center; border:0; border-radius:999px;
  background:transparent; color:inherit; box-shadow:none; font:inherit; cursor:pointer; -webkit-tap-highlight-color:transparent; }
.ps-pill button:disabled { opacity:.4; cursor:inherit; }
.ps-pill button.ps-on:disabled { opacity:.8; }
.ps-pill button:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.ps-pill svg { display:block; }
.ps-segs { position:relative; display:flex; flex:1 0 auto; border-radius:22px; background:color-mix(in srgb, var(--text) 9%, transparent); }
.ps-pill .ps-seg { position:relative; flex:1 0 auto; }
.ps-pill .ps-seg[aria-pressed="true"] { font-weight:800; }
.ps-glide { position:absolute; top:0; left:0; border-radius:999px; pointer-events:none; background:var(--panel); box-shadow:0 0 0 1px color-mix(in srgb, var(--text) 26%, transparent), 0 1px 8px rgba(0,0,0,.22);
  transition:transform .28s cubic-bezier(.3,.8,.3,1), width .28s cubic-bezier(.3,.8,.3,1); }
.ps-liked { position:absolute; top:3px; right:3px; color:var(--accent); }
.ps-tools { display:flex; align-items:center; justify-content:center; gap:2px; }
.ps-pill .ps-on { color:var(--accent); }
.ps-pill .ps-tool[aria-expanded="true"] { background:color-mix(in srgb, var(--text) 10%, transparent); }
.ps-divider { flex:none; width:1px; height:22px; margin:0 3px; background:color-mix(in srgb, var(--text) 22%, transparent); }
/* Too wide for one row: the letters, on as many lines as they need, then the tools. */
.ps-stacked .ps-row { flex-direction:column; align-items:stretch; }
.ps-stacked .ps-segs { flex-wrap:wrap; }
.ps-note { position:absolute; left:0; top:0; width:320px; max-width:calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)); box-sizing:border-box; pointer-events:auto; padding:6px; border-radius:18px;
  background:var(--panel); border:1px solid color-mix(in srgb, var(--text) 16%, transparent); box-shadow:0 10px 34px rgba(0,0,0,.3); }
.ps-note[hidden] { display:none; }
.ps-note .ps-text { display:block; box-sizing:border-box; width:100%; height:76px; margin:0; padding:8px 10px; resize:none; border:0; outline:0; border-radius:12px; background:transparent; color:var(--text);
  font:400 16px/1.4 -apple-system, system-ui, sans-serif; }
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
  // A touchstart's {x, y}, where a swipe can start: one finger, not in a field, the pill or the rounds sheet, nor in a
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

  function mount({ takes, initial, render, above = null }) {
    const keys = Object.keys(takes);
    // A single take, a shown prototype's, has nothing to switch to.
    const single = keys.length < 2;
    const params = new URLSearchParams(location.search);
    const qid = params.get('q');
    // The page in the card's list of prototypes: its question's round, else the shown prototype-<topic>.html.
    const here = qid || new URL(location.href).pathname.split('/').pop();
    const site = globalThis.ClaudeSite;
    const { questionDrafts } = globalThis.BoardUI;
    if (site) questionDrafts.use(site);
    if (!document.getElementById('ps-style')) document.head.insertAdjacentHTML('beforeend', `<style id="ps-style">${CSS}</style>`);
    // Framed in the board's reader sheet (app-reader.js openPage), whose header holds the ✕ and the Round pill.
    if (window.frameElement?.closest('.reader-sheet')) document.documentElement.classList.add('ps-in-sheet');
    let take = startTake(keys, params.get('variant'), initial);
    let question = null;
    let message = '';
    // A push opened this page (board/store.mjs pushUrl). Read once and dropped from the URL, so a reload stays on the
    // page; only the first load sends an already-picked question on to its card's thread.
    let fromPush = params.get('from') === 'push';
    if (fromPush) { const u = new URL(location.href); u.searchParams.delete('from'); history.replaceState(null, '', u); }

    if (above) document.body.append(above);
    const layer = document.createElement('div');
    layer.className = 'ps-switch';
    layer.innerHTML = `<div class="ps-pill" role="toolbar" aria-label="Prototype"></div><div class="ps-note" hidden><textarea class="ps-text" maxlength="${globalThis.BoardDraftBox.CAP}" placeholder="Note" aria-label="Note"></textarea></div><span class="ps-say" role="status"></span>`;
    layer.classList.add('ps-pending');
    document.body.append(layer);
    const pill = /** @type {HTMLElement} */ (layer.querySelector('.ps-pill'));
    const note = /** @type {HTMLElement} */ (layer.querySelector('.ps-note'));
    const text = /** @type {HTMLTextAreaElement} */ (layer.querySelector('.ps-text'));
    const say = (words) => { layer.querySelector('.ps-say').textContent = words; };
    // The ✕ and, on a card with earlier rounds, the Round pill and its sheet. boardCard: /api/board's card the question is on.
    const top = document.createElement('div');
    top.className = 'ps-top ps-pending';
    document.body.append(top);
    let boardCard = null;
    let sheet = false;
    const paintTop = () => {
      const rounds = boardCard?.prototypes?.rounds;
      const { roundPill, roundSheet } = globalThis.BoardUI;
      top.innerHTML = `${roundPill(rounds, here)}<button type="button" class="ps-close" data-ps-top="close" aria-label="Close">✕</button>${sheet && rounds ? roundSheet({ ref: boardCard.ref, rounds, here }) : ''}`;
    };
    paintTop();

    const held = () => heldOf(question, qid ? readDraft(qid) : {});
    let at = START;
    const pageSize = () => ({ width: layer.clientWidth, height: layer.clientHeight });
    const boxOf = (el) => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    function room() {
      const { width, height } = pageSize();
      const clear = getComputedStyle(layer);
      const [t, r, b, l] = [clear.paddingTop, clear.paddingRight, clear.paddingBottom, clear.paddingLeft].map(parseFloat);
      const view = document.activeElement === text ? inView() : { top: 0, bottom: height };
      return { left: l, right: width - r, top: Math.max(t, view.top + 8), bottom: Math.min(height - b, view.bottom - 8) };
    }
    function put(el, { left, top }) { el.style.left = `${left}px`; el.style.top = `${top}px`; }
    function putPill(corner) {
      put(pill, corner);
      if (!note.hidden) put(note, noteCorner(boxOf(pill), boxOf(note), room()));
    }
    function place() {
      pill.classList.toggle('ps-at-top', at.edge === 'top');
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
      const tools = qid && !message ? { ...now, canLike: Boolean(question?.options?.some((o) => o.id === take)) } : null;
      // Painting replaces the buttons, so the one in focus is found again.
      const { ps, take: letter } = pill.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset : { ps: null, take: null };
      pill.innerHTML = pillHtml({ takes, take, tools, noteOpen: !note.hidden, message });
      if (ps) [...pill.querySelectorAll('button')].find((b) => b.dataset.ps === ps && b.dataset.take === letter)?.focus({ preventScroll: true });
      if (text.value !== now.note) text.value = now.note;
      text.readOnly = now.locked;
      place();
    }
    function go(next) {
      take = next;
      const u = new URL(location.href); u.searchParams.set('variant', take); history.replaceState(null, '', u);
      paint();
      render(take);
    }
    function switchTo(next) {
      if (next === take) return;
      go(next);
      say(`${take}, ${takes[take]}`);
    }

    // The pill and the Round pill stay hidden until the first load settles (or 1.5s pass), so they appear complete in one paint.
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      layer.classList.remove('ps-pending');
      top.classList.remove('ps-pending');
    };
    setTimeout(reveal, 1500);
    async function load() {
      try { await fetchQuestion(); } finally { reveal(); }
    }
    async function fetchQuestion() {
      if (!site) return;
      if (!qid) {
        // A shown prototype asks nothing: only its card, for the Round pill.
        try {
          const board = await (await fetch(site.url('api/board'), { cache: 'no-store' })).json();
          boardCard = board.items.find((i) => i.prototypes?.rounds?.some((r) => r.shown && r.url === here)) || null;
          paintTop();
        } catch { /* keep the pill as it was */ }
        return;
      }
      try {
        const board = await (await fetch(site.url('api/board'), { cache: 'no-store' })).json();
        questionDrafts.take(board.drafts);
        // A resolved question is left out of /api/board, and its topic's resolved questions hold it
        // (docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md).
        const topic = board.ownerTopics.find((t) => t.questions.includes(qid));
        question = board.owner.find((q) => q.id === qid)
          || (topic && (await (await fetch(site.url('api/questions?topic=' + encodeURIComponent(topic.id)), { cache: 'no-store' })).json()).questions.find((q) => q.id === qid))
          || null;
        message = question ? '' : 'This prototype’s question is gone, so there is nothing to pick.';
        boardCard = topic && board.items.find((i) => i.questions?.topic === topic.id) || null;
        paintTop();
      } catch { /* keep the last question shown */ }
      if (fromPush && pickedChoice(question)) {
        const card = /^item:(.+)$/.exec(question.topic || '')?.[1];
        replaceWith(site.url(card ? `#selectedCard=${encodeURIComponent(card)}` : 'questions.html'));
        return;
      }
      fromPush = false;
      paint();
    }

    // What the heart and the note change, saved after a pause (ui-questions.js questionDrafts). keep() saves what changed
    // since it last ran in a request that outlives the page, which a save already under way might not.
    let changed = false;
    function change(part) {
      changed = true;
      writeDraft(qid, { ...readDraft(qid), ...part });
      paint();
    }
    function keep() {
      if (!changed) return;
      changed = false;
      writeDraft(qid, readDraft(qid));
      questionDrafts.flush(true);
    }
    function like() {
      const liked = held().liked === take;
      change({ choice: liked ? null : take });
      say(liked ? 'Like removed' : `Liked ${takes[take]}`);
    }
    function back() {
      keep();
      replaceWith(site.url(`questions.html#${encodeURIComponent(qid)}`));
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
      back();
    });
    // While the note is typed in, the pill and the note stay above the phone's keyboard.
    text.addEventListener('focus', () => {
      const { view } = inView();
      const stop = () => {
        for (const type of ['resize', 'scroll']) view.removeEventListener(type, place);
        text.removeEventListener('blur', stop);
        window.removeEventListener('pagehide', stop);
        place();
      };
      for (const type of ['resize', 'scroll']) view.addEventListener(type, place);
      text.addEventListener('blur', stop);
      window.addEventListener('pagehide', stop);
      place();
    });
    // A tap on the design, which is a frame, closes the note: the page only sees its focus go there.
    window.addEventListener('blur', () => { if (!note.hidden && document.activeElement?.tagName === 'IFRAME') openNote(false); });

    let from = null;
    const drag = draggable(pill, {
      start() { from = boxOf(pill); },
      move(dx, dy) {
        const inside = room();
        putPill({ left: clamp(from.left + dx, inside.left, inside.right - from.width), top: clamp(from.top + dy, inside.top, inside.bottom - from.height) });
      },
      drop() { at = restOf(boxOf(pill), pageSize()); place(); },
    });
    pill.addEventListener('click', (e) => {
      if (drag.click(e)) return;
      const button = e.target.closest('[data-ps]');
      const act = button?.dataset.ps;
      if (act === 'go') switchTo(button.dataset.take);
      else if (act === 'like') like();
      else if (act === 'note') openNote(note.hidden);
      else if (act === 'back') back();
    });
    new ResizeObserver(place).observe(layer);
    // ✕ follows the hidden header's back arrow, so it goes where back goes (ui-page-header.js backStep).
    top.addEventListener('click', (e) => {
      const round = e.target.closest('[data-ps-round]')?.dataset.psRound;
      if (round) { replaceWith(site.url(round)); return; }
      const act = e.target.closest('[data-ps-top]')?.dataset.psTop;
      if (act === 'close') document.querySelector('header.top a.back').click();
      else if (act === 'rounds') { sheet = !sheet; paintTop(); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !note.hidden) { openNote(false); pill.querySelector('[data-ps="note"]')?.focus({ preventScroll: true }); return; }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && !single) switchTo(takeAt(keys, take, -1));
      else if (e.key === 'ArrowRight' && !single) switchTo(takeAt(keys, take, 1));
      else if (e.key === 'Escape' && sheet) { sheet = false; paintTop(); }
    });
    let touch = null;
    document.addEventListener('touchstart', (e) => { touch = swipeStart(e); }, { passive: true });
    document.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      const step = touch && t ? swipeStep(touch, { x: t.clientX, y: t.clientY }) : 0;
      touch = null;
      if (step && !single) switchTo(takeAt(keys, take, step));
    }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); else load(); });
    window.addEventListener('pagehide', keep);

    go(take);
    load();
    return { takes: keys, get take() { return take; }, go: switchTo };
  }

  globalThis.PrototypeSwitcher = { takeAt, startTake, pickedChoice, heldOf, pillHtml, restOf, cornerOf, noteCorner, swipeStep, swipeStart, typing, mount };
})();
