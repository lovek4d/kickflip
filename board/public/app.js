// The board view. Each app-*.js file registers a part with BoardView.part((B) => …); BoardView.create(root, site, opts)
// builds one board's B over its root element and its site root (such as '/hub-orchestrator', through ClaudeSite.site),
// and mount() runs the parts in load order, then renders the board from /api/board and per-item threads from
// /api/thread. Actions go out as events through B.site.send (each wakes Claude). Parts add listeners, intervals,
// timers and unmount steps only through B.on, B.every, B.later and B.atUnmount, so unmount() undoes
// them all and no board's state outlives its view but what B.keep keeps for its next mount in this page.
// BoardView.markup({title}) (app-markup.js) is the root's inner HTML. BoardView.page(root, site, run) gives a board's other views
// (view-*.js) the same site, $ and recorders.
// opts, from the app shell (shell.js):
//   signal(fn) → off   calls fn on each change signal for this board, from the hub's one stream
//   grew(fn) → off     calls fn as a log this board's tasks show gained something (app-snapshot.js askLogs)
//   streaming() → bool true while that stream is open, when the page's down-check rests
// A board's view state, whatever the owner set on it, is kept through B.keep and read back from B.place
// ([a board's view state lives in its place](docs/adr/2026-12-17-1815-a-boards-view-state-lives-in-its-place.md)).
// A board view's B.drafts is its composer drafts (drafts.js), made as it mounts.
// Load this after ui-*.js, attach.js, drafts.js and toasts.js, and before the app-*.js files.
window.BoardView = (function () {
  const parts = [];
  const part = (fn) => { parts.push(fn); };
  // route → what a board's view kept as it unmounted, which its next mount in this page reads as B.place.
  const places = new Map();
  // route → a mounted board's place as it is now.
  const shown = new Map();
  const collect = (keepers) => Object.assign({}, ...keepers.map((fn) => fn()));

  // docs/adr/2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md
  // docs/adr/2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md
  // A reload keeps each board's open cards, sheets, place, unsaved picks and notes and the designs its prototypes last
  // showed, and nothing of the Done lane's (app-lanes.js). This tab's
  // sessionStorage takes them as the page hides or goes (a phone drops a hidden page with no pagehide), marking the
  // history entry, and a reload, or a load of a marked entry, seeds `places` from them. `reloaded` marks a seeded place,
  // and `returns` the board the reload is of, whose address opens no card. A sheet's saved state is JSON (app-core.js
  // keepSheet).
  const RELOAD_KEY = 'boardPlaces';
  const reloadKept = ({ openItems, threads, sheets, y, tops, from, drafts }) => ({ openItems, threads, sheets, y, tops, from, drafts });
  function keepForReload() {
    const out = {};
    for (const [route, place] of places) out[route] = reloadKept(place);
    for (const [route, now] of shown) out[route] = reloadKept(now());
    try {
      sessionStorage.setItem(RELOAD_KEY, JSON.stringify(out));
      history.replaceState({ ...history.state, [RELOAD_KEY]: true }, '');
    } catch { /* no storage: a reload starts fresh */ }
  }
  try {
    // iOS reports its reload of a dropped page as `navigate`, keeping the entry's state.
    const load = /** @type {PerformanceNavigationTiming | undefined} */ (performance.getEntriesByType('navigation')[0]);
    if (history.state?.[RELOAD_KEY] || load?.type !== 'navigate') {
      const here = location.pathname.replace(/^\/+|\/+$/g, '');
      for (const [route, kept] of Object.entries(JSON.parse(sessionStorage.getItem(RELOAD_KEY) || '{}'))) places.set(route, { ...kept, reloaded: true, returns: route === here });
      // The board puts its own scroll back once it draws; the browser's offset would land elsewhere, and on iOS leave
      // the page unpainted (docs/adr/2026-11-06-1130-scroll-restore-is-off-only-for-the-update-reload.md).
      if (places.has(here)) history.scrollRestoration = 'manual';
    }
  } catch { /* no navigation timing or storage: a fresh load */ }
  // A prototype's viewer, framed in the reader sheet, runs this file too and shares the tab's storage, but holds no board:
  // only the page around it keeps the places.
  if (globalThis.top === globalThis.window) {
    globalThis.addEventListener?.('pagehide', keepForReload);
    globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.hidden) keepForReload(); });
  }

  // Every board shares the hub's one origin, so each keeps its keys under site:<route>:. Thread drafts from before
  // drafts lived on the server (drafts.js) are per card and keep their own keys.
  function storeFor(route) {
    const keyOf = (k) => (/^draft:(?!ask$)/.test(k) ? k : `site:${route}:${k}`);
    // The keys boards kept unprefixed move once, to the first board opened; a key whose new name is taken stays.
    try {
      const old = [];
      for (let i = 0; i < localStorage.length; i++) old.push(localStorage.key(i));
      // Read marks moved to the board (docs/adr/2026-11-05-0910-read-marks-live-on-the-board.md), so this browser's old copies go.
      for (const k of old.filter((k) => /^(site:[\w-]+:)?(seenThreads|dismissedAnswers)$/.test(k))) localStorage.removeItem(k);
      // The saved copy moved to IndexedDB (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md).
      // The board filter is kept until reload, not on the device (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md).
      for (const k of old.filter((k) => /^(site:[\w-]+:)?boardFilter$/.test(k))) localStorage.removeItem(k);
      for (const k of old.filter((k) => k === 'boardSnapshots' || k.startsWith('boardSnapshot:'))) localStorage.removeItem(k);
      // Open cards live only in the page (docs/adr/2026-12-21-0123-open-cards-live-only-in-the-page.md), so a stored set goes.
      for (const k of old.filter((k) => /^(site:[\w-]+:)?openItems$/.test(k))) localStorage.removeItem(k);
      for (const k of old.filter((k) => /^(wave|lanes|draft:ask|foldOpen:.+)$/.test(k))) {
        if (localStorage.getItem(keyOf(k)) != null) continue;
        localStorage.setItem(keyOf(k), localStorage.getItem(k));
        localStorage.removeItem(k);
      }
    } catch { /* no storage: nothing to move */ }
    return {
      get(k, d) { try { const v = localStorage.getItem(keyOf(k)); return v == null ? d : JSON.parse(v); } catch { return d; } },
      set(k, v) { try { localStorage.setItem(keyOf(k), JSON.stringify(v)); } catch {} },
      remove(k) { try { localStorage.removeItem(keyOf(k)); } catch {} },
    };
  }

  // What every view of one site shares: its ClaudeSite.site, a $ and $$ scoped to its root, and the recorders. Each
  // recorder returns a function that undoes what it added, and stop() runs every one still pending, so a view adds
  // listeners, intervals, timers and unmount steps only through them. Before start() and after
  // stop() they add nothing. B.sleep(ms) resolves after ms, and never once the view is gone, so a retry loop stops.
  const PAGE_TICK = 15000;
  function base(root, siteRoot) {
    const site = ClaudeSite.site(siteRoot);
    const route = new URL(site.url('')).pathname.replace(/^\/+|\/+$/g, '');
    // attach.js uploads each composer's files to the site of the [data-site] around it.
    root.dataset.site = site.root;
    let alive = false;
    const undo = new Set();
    const own = (off) => { undo.add(off); return () => { undo.delete(off); off(); }; };
    const on = (target, type, fn, opts) => {
      if (!alive || !target) return () => {};
      target.addEventListener(type, fn, opts);
      return own(() => target.removeEventListener(type, fn, opts));
    };
    const every = (ms, fn) => {
      if (!alive) return () => {};
      const t = setInterval(fn, ms); // poll: none, each B.every names its own
      return own(() => clearInterval(t));
    };
    const later = (ms, fn) => {
      if (!alive) return () => {};
      const off = () => clearTimeout(t);
      const t = setTimeout(() => { undo.delete(off); fn(); }, ms);
      return own(off);
    };
    // The page's one repaint timer: every job registered by tick(fn, beats = 1) runs on each beats-th beat of one 15 s
    // interval, started with the first job. whileDown(streaming, fn) is the one check for a view's data while the hub
    // stream is down.
    const jobs = new Set();
    let beat = 0;
    let beating = null;
    const tick = (fn, beats = 1) => {
      const job = { fn, beats };
      jobs.add(job);
      beating ??= every(PAGE_TICK, () => { beat++; for (const j of [...jobs]) if (beat % j.beats === 0) j.fn(); }); // poll: page-tick
      return own(() => jobs.delete(job));
    };
    const whileDown = (streaming, fn) => tick(() => { if (!document.hidden && !streaming()) fn(); }); // poll: down-check
    const sleep = (ms) => new Promise((resolve) => { later(ms, resolve); });
    const atUnmount = (fn) => { if (alive) own(fn); };
    const $ = (s, el = root) => el.querySelector(s);
    const $$ = (s, el = root) => el.querySelectorAll(s);
    let toasts = null;
    const toast = (text) => {
      if (!alive) return;
      if (!toasts) {
        toasts = BoardToasts.create(root);
        own(() => { toasts.destroy(); toasts = null; });
      }
      toasts.toast(text);
    };
    on(root, 'attach-notice', (ev) => toast(ev.detail.text));
    const store = storeFor(route);
    const B = { root, site, route, store, toast, $, $$, on, every, tick, whileDown, later, sleep, atUnmount,
      // A load nothing answers gives up after this, so an asleep host reads as out of reach and the next retry asks anew.
      loadTimeout: 20000, alive: () => alive, own: (off) => (alive ? own(off) : off()) };
    return {
      B,
      start() { alive = true; },
      stop() {
        alive = false;
        for (const off of [...undo]) off();
        undo.clear();
      },
    };
  }

  function create(root, siteRoot, opts = {}) {
    const { B, start: begin, stop } = base(root, siteRoot);
    const { store } = B;
    const place = places.get(B.route) || null;
    places.delete(B.route);
    // What the board's tasks bring beside it, by row and task (ui-enums.js KEPT), which its sync keeps (app-snapshot.js
    // takePatch, startFill).
    const kept = globalThis.BoardUI.keptMaps();
    // Redraws what is open of a row as its things change, by row: fn(keys), the tasks they changed for. Each part adds its own.
    B.redraws = {};
    // board is the last /api/board; fresh the
    // header's time, ui-header.js nextFresh's {at, sig}.
    const state = {
      board: null,
      kept,
      // Whether the server has sent or confirmed that board; until then it is the saved copy.
      landed: false,
      fresh: null,
      // The open cards, by key.
      openItems: new Set(place?.openItems),
      // Each card's lane as last drawn, to see which cards moved.
      laneOf: new Map(),
      threadCache: kept.threads,
      notesCache: kept.notes,
      // The parts of the board's sync still to come (app-snapshot.js fillBoard).
      owes: [],
      // Main's refresh icon (ui-try.js mainPull): a tap waiting on the server, and the failed pull's reason open on touch.
      mainPull: { open: false },
      // The Done cards Show more paged in from the archive past the board's own (app-lanes.js), and how many older ones
      // the archive holds past them, null before the first page; linked: those a link fetched by key (app.js focusCard).
      archived: place?.archived || { cards: [], left: null, linked: [] },
      // While the search has words: the archive's Done cards matching them, fetched as the owner types (app-lanes.js
      // findArchived), and how many more matches the archive holds past them. key is the words they answer, and pending
      // says their first page hasn't come.
      found: place?.found || { key: '', cards: [], left: 0, pending: false },
    };
    const subscribed = (on) => (on ? (fn) => { if (B.alive()) B.own(on(fn)); } : null);
    const signal = subscribed(opts.signal);
    const grew = subscribed(opts.grew);
    // B.keep(fn): a part adds fn() → {…} to what the board keeps as it unmounts, read before any part's unmount step,
    // and as the page hides or goes (keepForReload).
    const keepers = [];
    const keep = (fn) => { if (B.alive()) keepers.push(fn); };
    // returning: a reload returns the owner to the board, so its address opens no card (readFragment).
    Object.assign(B, { store, state, signal, grew, streaming: opts.streaming || (() => false), pause: opts.pause, context: opts.context, away: opts.away, faults: opts.faults, place, keep, returning: Boolean(place?.returns) });

    function mount() {
      if (B.alive()) return;
      begin();
      // Copies, as a fetch the left board still has out fills its own.
      keep(() => ({ openItems: [...state.openItems], found: { ...state.found, cards: [...state.found.cards] },
        archived: { ...state.archived, cards: [...state.archived.cards], linked: [...state.archived.linked] } }));
      B.drafts = BoardDrafts.create(B);
      const { questionDrafts } = BoardUI;
      questionDrafts.use(B.site, place?.drafts);
      B.own(questionDrafts.withFiles(B.site.root));
      keep(() => ({ drafts: questionDrafts.kept() }));
      // What was typed or picked is sent as a box loses focus and as the board is left (draft-sends.js).
      const { draftSends } = BoardUI;
      B.on(B.root, 'focusout', () => draftSends.flush(B.site.root));
      B.atUnmount(() => draftSends.flush(B.site.root, { keepalive: true }));
      for (const p of parts) p(B);
      shown.set(B.route, () => collect(keepers));
      start(B);
    }
    function unmount() {
      if (B.alive()) { places.set(B.route, collect(keepers)); shown.delete(B.route); }
      keepers.length = 0;
      stop();
    }
    return { B, mount, unmount };
  }

  // A view other than the board: run(B) adds what it needs through B's recorders when the view mounts.
  // → {B, mount, unmount}
  function page(root, siteRoot, run) {
    const { B, start: begin, stop } = base(root, siteRoot);
    return {
      B,
      mount() { if (B.alive()) return; begin(); run(B); },
      unmount: stop,
    };
  }

  // The board itself, after every part: rendering, the URL fragment, loading and the change signal.
  function start(B) {
    const { $, $$, store, state, steady, markSeen } = B;
    const { setHTML } = BoardUI;

    // One loading screen covers the lanes and the desktop pane until the board's first render, which paints both
    // (renderPane): the saved copy's or the first load's. It is held back 500 ms, then fades in, so a quicker paint shows
    // none of it (docs/adr/2026-12-03-2330-the-loading-screen-holds-500-ms-then-fades-in.md). From 5 s a muted line says
    // the host is slow. A load that times out or that nothing answers keeps it while the loads retry; the landing replaces
    // it only when the hub says the board is down (showDown) or it throws while drawing (drawFailed)
    // (docs/adr/2026-11-17-0017-one-loading-screen-until-the-board-first-paints.md).
    B.root.classList.add('loading');
    const hold = B.later(500, () => B.root.classList.add('loading-shown'));
    const slowLine = B.later(5000, () => { $('#boardLoading .board-loading-slow').hidden = false; });
    const loading = () => B.root.classList.contains('loading');
    // docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
    // What the shell's background work waits for (shell.js): B.painted once the board, its saved copy or the landing
    // shows, and B.synced once the first load and the sync after it are over, whether they succeeded or not. Leaving
    // the board ends both waits.
    let painted;
    let synced;
    B.painted = new Promise((resolve) => { painted = resolve; });
    B.synced = new Promise((resolve) => { synced = resolve; });
    B.synced.then(B.readyPrototypes);
    B.atUnmount(() => { painted(); synced(); });
    function lift() {
      B.root.classList.remove('loading');
      hold();
      slowLine();
      painted();
    }

    // The open cards a reload brought back, until the first load lands: one in Done by then, in the saved copy or the
    // load, closes.
    const broughtBack = new Set(B.place?.reloaded ? B.place.openItems : []);

    // The spinUntil taps waiting for their change to show.
    const showing = new Set();
    // The cards as last drawn, by key, and what gives one its place among them (ui-order.js).
    let placed = new Map();
    const place = (i) => `${i.lane} ${globalThis.BoardUI.rankOf(i)} ${i.sortAt}`;
    // Renders open threads from state.threadCache, which the board's sync fills (app-threads.js takeThreads, threadsFill).
    function render(load = null) {
      const d = state.board;
      // The cards as the outbox has them (ui-snapshot.js tapped, answered), the lanes and strips drawing from these.
      const items = drawn(d);
      drawnDone = tapSign(items, d.items);
      // The title is the board menu's button (app-header.js), its first text the title.
      const title = $(':scope > .top h1 button');
      const named = title?.firstChild?.nodeType === 3 ? title.firstChild : null;
      if (d.title && title && named?.nodeValue !== d.title) {
        if (named) named.nodeValue = d.title; else title.insertAdjacentHTML('afterbegin', BoardUI.esc(d.title));
      }
      if (d.title && document.title !== d.title) document.title = d.title;
      // An open card that changed lane since the last paint closes in its new lane, and leaves state.openItems,
      // before steady picks its anchor, so the page keeps on a card still where it was.
      // A card whose thread's box has focus stays open, Done included, and the page follows the box (steady anchors the
      // field typed in; docs/adr/2026-12-09-1340-the-page-follows-a-card-the-owner-just-acted-on.md).
      const typing = document.activeElement?.closest?.('form[data-reply]')?.dataset.reply;
      const movedLane = (i) => state.laneOf.get(i.key) !== undefined && state.laneOf.get(i.key) !== i.lane;
      const doneOnReload = (i) => i.lane === 'done' && broughtBack.has(i.key);
      const moved = new Set(items.filter((i) => i.key !== typing && state.openItems.has(i.key) && (movedLane(i) || doneOnReload(i))).map((i) => i.key));
      // Closed once, so a Done card the owner opens before the load lands stays open.
      for (const key of moved) { state.openItems.delete(key); broughtBack.delete(key); }
      state.laneOf = new Map(items.map((i) => [i.key, i.lane]));
      // The closed cards the owner's own taps move, as one is made, saved or refused, which steady doesn't follow but for
      // the one being tapped. An open one is being read, and is held like any other.
      const byTap = new Set(items.filter((i) => {
        const was = placed.get(i.key);
        return was && !state.openItems.has(i.key) && (was.trying || i.trying) && place(was) !== place(i);
      }).map((i) => i.key));
      placed = new Map(items.map((i) => [i.key, i]));
      steady(() => {
        B.renderHeader(d);
        B.renderBuild();
        B.renderWaits(d);
        B.paintMain();
        B.takeMarks(d.items);
        B.drafts.take(d.drafts, d.items.map((i) => i.key));
        BoardUI.questionDrafts.take(d.drafts);
        globalThis.BoardUI.formDrafts.take(B.site.root, d.drafts);
        for (const it of d.items) if (state.openItems.has(it.key)) markSeen(it);
        // An open card's thread is renderThread's (app-threads.js), so a lane repaint leaves it as it is.
        const strips = B.captureStrips();
        setHTML($('#lanes'), B.lanesHtml(d, items), { keep: '[data-thread]' });
        for (const el of $$('details.item[open]')) B.drawThread(el.dataset.key);
        B.moveStrips(items, strips);
        B.renderPane(d, items);
        B.renderLinked();
        B.renderTagBanner();
        B.renderFilterBanner();
        B.keepCardMenu();
        B.renderNew(d);
        B.refreshNotes();
        B.refreshQuestions();
        B.refreshPrototypes();
      }, { moved: byTap });
      lift();
      B.renderLate();
      B.flashChanged();
      B.signCards(load);
      checkShown();
      // What follows a card closing can send its taps, which repaints, so it waits for this paint's own caller to end.
      if (moved.size) queueMicrotask(() => { if (B.alive()) for (const key of moved) if (!state.openItems.has(key)) B.cardClosed(key); });
    }

    // A tap entering or leaving the outbox, its first failed try or its refusal redraws the lanes at once.
    // A card whose questions all have a sent answer set in the answer outbox draws answered the same way.
    // Each says where the owner's messages and answers on it are (outgoing).
    const drawn = (d) => {
      const outbox = store.get('outbox', []);
      const { ANSWER_OUTBOX, tapped, answered, outgoing } = BoardUI;
      const sets = store.get(ANSWER_OUTBOX, []);
      return outgoing(answered(tapped(d.items, outbox), sets, d.owner), { outbox, sets, threads: state.threadCache });
    };
    const tapSign = (items, board) => { const same = new Set(board); return JSON.stringify(items.filter((i) => !same.has(i))); };
    const doneTaps = () => tapSign(drawn(state.board), state.board.items);
    let drawnDone = '';
    B.atUnmount(BoardUI.onOutbox(() => {
      if (!state.board) return;
      const now = doneTaps();
      if (now === drawnDone) return;
      drawnDone = now;
      render();
    }));

    // docs/adr/2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md
    // #selectedCard=<file>/<id> (or the older #item=) opens that card (focusCard); push notifications link here
    // (docs/adr/2026-10-29-1639-a-push-lands-where-the-owner-answers.md).
    // #show=<box>,… sets the board filter to show only those boxes (app-lanes.js showOnly), as a needs-you push does, and
    // leaves the address (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md).
    // The card the address named before the board's first load, {key, landedAt}: the saved copy tries it and keeps
    // it, and the first load runs it again and drops it. landedAt is B.ownerMoves() as the copy landed the page there:
    // the owner scrolling or pressing since leaves the page to them.
    let pending = null;
    let loaded = false;
    function readFragment() {
      const { selectedCard, show } = AppRouter.fragmentOf(location.hash);
      if (show) { B.saveFragment({}); B.showOnly(show); }
      if (selectedCard) focusCard(selectedCard);
    }
    function runPending() {
      if (pending && !(pending.landedAt !== undefined && pending.landedAt !== B.ownerMoves())) focusCard(pending.key);
    }
    function landOn(el, find) {
      B.land(el, find);
      if (pending) pending.landedAt = B.ownerMoves();
    }
    // A board this page left goes back to where the owner left it once it first renders, unless a fresh link names a card
    // ([a board's view state lives in its place](docs/adr/2026-12-17-1815-a-boards-view-state-lives-in-its-place.md)).
    const returnToPlace = () => B.restorePlace({ linked: Boolean(pending) });
    // The first load has landed: a card a reload brought back that the board no longer holds, such as a Done one the
    // archive took, stays closed should Show more page it in.
    function endBroughtBack() {
      const onBoard = new Set(state.board.items.map((i) => i.key));
      for (const key of broughtBack) if (!onBoard.has(key)) state.openItems.delete(key);
      broughtBack.clear();
    }
    // Every way to a card goes here: a link, a push, a pick in the pane or the search, and the address on load. Opens
    // card key, moved or not, and lands the page on it (app-core.js land), the address naming it; inPlace opens it where
    // it is, with no scroll. A card not on the board is a Done card the archive holds, fetched by its key and opened in
    // Done (app-lanes.js fetchArchived), else a notice says so. A task still in New goes to its New strip row
    // (docs/adr/2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md); a card the filters or
    // the search hide asks to reset them. Before the first load the card is pending, and a card the saved copy lacks
    // waits for it.
    function focusCard(key, { inPlace = false } = {}) {
      if (!loaded) pending = { key };
      if (!state.board) return;
      key = BoardUI.record(state.board.moved, key) || key;
      const it = [...state.board.items, ...state.archived.cards, ...state.archived.linked].find((i) => i.key === key);
      if (it) show(it, inPlace);
      else if (loaded) fromArchive(key);
    }
    async function fromArchive(key) {
      let card;
      try { card = await B.fetchArchived(key); } catch (e) { B.toast(globalThis.BoardUI.unreadWords(e, 'That task', 'Could not load that task.')); return; }
      if (!B.alive()) return;
      if (card) { show(card); return; }
      B.saveFragment({ selectedCard: null });
      B.notice(`There is no task ${key} on this board, nor in its Done archive.`);
    }
    function show(it, inPlace) {
      B.saveFragment({ selectedCard: it.key });
      if (it.isNew) {
        showNew(it);
        return;
      }
      // The address stays until the owner answers; a no drops the card from it. The saved copy leaves the asking to
      // the first load.
      if (B.hiddenOnBoard(it)) {
        if (loaded) showHidden(() => show(it, inPlace), () => B.saveFragment({ selectedCard: null }));
        return;
      }
      state.openItems.add(it.key);
      B.setLaneOpen(it.lane, true);
      render();
      const el = $(`details.item[data-key="${CSS.escape(it.key)}"]`);
      if (!el) { if (loaded) unshown(it); return; }
      if (!inPlace) landOn(el);
    }
    // A New task's row: the New strip opens first, as a shut <details> gives the row no box to scroll to; a row the
    // search keeps out of the strip asks to end the search
    // ([A link to a New task opens its shut group](docs/adr/2026-12-15-1630-a-link-to-a-new-task-opens-its-shut-group.md)).
    function showNew(it) {
      const row = () => $(`#newStrip .new-entry[data-key="${CSS.escape(it.key)}"]`);
      if (!row()) {
        if (B.searchWords().length && loaded) showHidden(() => show(it), () => B.saveFragment({ selectedCard: null }));
        else if (loaded) unshown(it);
        return;
      }
      const shut = row().closest('details:not([open])');
      if (shut) globalThis.BoardUI.setFold(shut, true);
      landOn(row(), row);
      B.highlight(row());
    }
    // A card on the board that drew nowhere: a notice says so, and the address drops it.
    function unshown(it) {
      B.saveFragment({ selectedCard: null });
      B.notice(`Task ${it.ref || it.key} is on this board but couldn't be shown.`);
    }
    // The owner's own moves rewrite the fragment in place, with no history entry and no hashchange.
    B.saveFragment = (changes) => {
      const hash = AppRouter.hashWith(location.hash, changes);
      if (hash !== location.hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
    };
    B.on(window, 'hashchange', readFragment);
    // A card link whose hash is already the page's fires no hashchange, so its tap opens the card here.
    B.on(B.root, 'click', (ev) => {
      const a = ev.target.closest?.('a[href^="#item="], a[href^="#selectedCard="]');
      if (!a || ev.defaultPrevented || a.getAttribute('href') !== location.hash || !state.board) return;
      ev.preventDefault();
      readFragment();
    });
    // A card the Todo filter or the board search hides opens on the owner's yes to resetting the filters; a no leaves everything as it was
    // (declined runs then, for what the address must drop).
    async function showHidden(open, declined = () => {}) {
      if (await B.resetFilterToShow()) open(); else declined();
    }
    // The saved copy is read beside the first load, which asks only for the changes since its number, and paints live if
    // the browser hands it over before a board lands: it may do so late, or never
    // ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)).
    // The lines that catch-up changes flash (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md).
    // A copy of another shape paints only once a load has failed (state.down), and the next load then asks for the whole
    // board. A copy the page can't draw is dropped.
    let saved = null;
    // Resolves once the copy is on screen, and never without one.
    let copyDrawn;
    const copyShows = new Promise((resolve) => { copyDrawn = resolve; });
    function paintCopy() {
      if (!saved || !B.alive() || state.view === 'fresh') return;
      const old = saved.shape !== document.documentElement.dataset.shape;
      const { down } = state;
      if (old && !down) return;
      const copy = saved;
      saved = null;
      try { drawCopy(copy, old); } catch (e) {
        console.error(e);
        state.board = null;
        for (const things of Object.values(state.kept)) things.clear();
        B.setView(null);
        return;
      }
      copyDrawn();
      if (down) { clearDown(); B.linkDown(); }
    }
    function drawCopy(copy, old) {
      state.oldCopy = old;
      state.board = copy.board;
      for (const [name, things] of Object.entries(state.kept)) for (const [key, thing] of Object.entries(copy[name])) things.set(key, thing);
      state.owes = copy.owes;
      state.fresh = { at: copy.savedAt, sig: null };
      B.setView('fresh');
      render();
      // The saved copy's lanes are not a lane change seen live: a card that moved while the page was closed stays open,
      // unless a reload finds it in Done (broughtBack).
      state.laneOf = new Map();
      runPending();
      returnToPlace();
      B.holdForFlash();
      B.linkUp();
    }

    // The first load takes over app.html's BoardBoot fetches, so only the first view mounted takes them, and only for
    // its own board; with none started, the first load asks since the same number, the saved copy's (B.copyNumber). A
    // load with neither a board on screen nor a copy's number gets a whole board, which carries no threads, so it fetches
    // the open cards' threads beside it; a patch carries the threads that changed
    // (docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md). via is ui-header.js nextFresh's: a refresh or a change
    // signal fetches every open thread anew rather than share a load that started before the change.
    let boot = globalThis.BoardBoot || null;
    globalThis.BoardBoot = null;
    if (boot?.route && boot.route !== B.route) boot = null;
    let copyNumber = B.copyNumber();
    // Whatever an earlier visit left unsent goes out once a load has reached the board, though the page opened from its saved
    // copy, which is fresh before that load, so land's first is false and a 304 never lands.
    let resent = false;
    // The files a reload left in the board's text boxes go up now too, their drafts in (attach.js resume).
    const resend = () => { resent = true; B.resendOutbox(); B.resendReads(); B.resendAnswers(); BoardAttach.resume(B.site.root); };
    const resendOnce = () => { if (!resent) resend(); };
    // A failed answer, carried to showDown for BoardUI.downOf.
    const unanswered = (r) => Object.assign(new Error(`board ${r.status}`), { answer: r });
    // Asks for the board since a change number, whole with none. tag: since is the board on screen's, so an unchanged one
    // answers 304 with no body (docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md).
    // → {answer, drop}: the answer, null for a 304, and what aborts the request
    function askBoard(since, { tag = false } = {}) {
      const request = new AbortController();
      const drop = () => request.abort();
      const stopTimer = B.later(B.loadTimeout, drop);
      const answer = fetch(B.site.url('api/board?' + (since === null ? 'first=1' : 'since=' + encodeURIComponent(since))), { cache: 'no-store', signal: request.signal, ...(tag ? { headers: { 'if-none-match': `"${since}"` } } : {}) })
        .then((r) => (r.status === 304 ? null : r.ok ? r.json().catch(() => { throw unanswered(r); }) : Promise.reject(unanswered(r))))
        .finally(stopTimer);
      return { answer, drop };
    }
    // A patch that came before the saved copy it is for draws nothing alone, so the whole board is asked for while the
    // copy may still come. → whichever comes first: the whole board, or patch once the copy shows
    async function boardFor(patch) {
      const whole = askBoard(null);
      try { return await Promise.race([whole.answer, copyShows.then(() => patch)]); } finally { whole.drop(); }
    }
    async function loadBoard({ via = 'poll' } = {}) {
      const load = B.boardLoad = (B.boardLoad || 0) + 1;
      const started = boot;
      boot = null;
      // A reload names the change number of the board on screen, and a changed board answers a patch of what changed
      // after it (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md).
      const shown = state.view === 'fresh' && !state.oldCopy ? state.board.version : null;
      const since = started ? started.since : shown ?? copyNumber;
      copyNumber = null;
      // The open threads draw once this load's board has landed or failed (app-threads.js loadThread's after).
      let boardIn;
      const after = new Promise((resolve) => { boardIn = resolve; });
      const threads = since !== null ? [] : [...state.openItems].map((k) => B.loadThread(k, { from: started?.threads.get(k) || null, force: via !== 'poll', after }));
      let landed = false;
      try {
        let board = await (started?.board || askBoard(since, { tag: shown !== null }).answer);
        if (board && board.since !== undefined && state.view !== 'fresh' && B.alive()) board = await boardFor(board);
        if (board) land(board, load);
        else { state.landed = true; B.linkUp(); resendOnce(); B.refreshPrototypes(); }
        boardIn();
        landed = true;
      } catch (e) {
        boardIn();
        B.linkDown();
        if (state.view !== 'fresh' && B.alive()) showDown(BoardUI.downOf(e.answer || null));
      }
      B.fillBoard().then(() => { synced(); if (landed) { B.keepShownFiles(); B.askLogs(); } });
      await Promise.all(threads);
      if (landed) { B.landed(); B.cleanUp(); }
      if (state.view === 'fresh') B.endFlash();
    }

    // A board out of reach with nothing on screen paints a saved copy of any shape. Until one is read, or with none it can
    // draw, the landing, the kickflip mark and down's two lines, takes the board's place, and
    // the landing retries every 5 s while the board can come back by itself
    // (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). While the loading screen is
    // up, a load nothing answered leaves it there, retrying on the same 5 s, as only the hub can say the board is down.
    function showDown(down) {
      state.down = down;
      paintCopy();
      if (state.view === 'fresh') return;
      if (down.state === 'unreachable' && loading()) return;
      lift();
      $('#downLanding').innerHTML = BoardUI.downLanding(down);
      $('#downLanding').hidden = false;
      B.root.classList.add('down');
      B.renderLate();
    }
    function clearDown() {
      state.down = null;
      $('#downLanding').hidden = true;
      B.root.classList.remove('down');
      B.renderLate();
    }
    // A board that loaded but threw while drawing shows the landing in its place with the error; the link stays online, and
    // the next board that draws clean clears it (land).
    function drawFailed(err) {
      console.error(err);
      state.down = { state: 'draw', error: err };
      lift();
      $('#downLanding').innerHTML = BoardUI.drawLanding(err);
      $('#downLanding').hidden = false;
      B.root.classList.add('down');
      B.renderLate();
    }
    B.on(B.root, 'click', (ev) => {
      const what = state.down?.error && ev.target.closest?.('button[data-draw]')?.dataset.draw;
      if (what === 'reload') location.reload();
      else if (what === 'copy') {
        navigator.clipboard?.writeText(state.down.error.stack || String(state.down.error)).then(() => B.toast('Copied'), () => B.toast('Couldn’t copy'));
      } else if (what === 'more') {
        const pre = $('#downLanding .down-landing-stack');
        pre.hidden = !pre.hidden;
        ev.target.textContent = pre.hidden ? 'Show details' : 'Hide details';
      }
    });
    B.every(5000, () => { if (state.down?.retries && !document.hidden) loadBoard(); }); // poll: down-retry

    // A board from the server, a load's or an events POST's, or a patch from the board on screen (ui-patch.js). One numbered
    // lower than the board on screen (sync.mjs) leaves it as it is, so a slow load can't undo a newer one; a newer patch from a board
    // no longer on screen, which another answer replaced meanwhile, reloads instead. A patch's threads and notes go into
    // their caches before the board draws; a whole board, which carries neither, is followed by the answers that do
    // (app-snapshot.js fillBoard). → whether it landed
    function land(answer, load) {
      if (state.view === 'fresh' && state.board && answer.version < state.board.version) return false;
      const board = answer.since === undefined ? answer : BoardUI.applyPatch(state.view === 'fresh' ? state.board : null, answer);
      if (!board) { signalled(); return false; }
      const first = state.view !== 'fresh';
      state.board = board;
      state.oldCopy = false;
      state.landed = true;
      if (answer.since !== undefined) B.takePatch(answer);
      if (state.down) clearDown();
      B.setView('fresh');
      B.linkUp();
      try { render(load); } catch (e) { drawFailed(e); return true; }
      B.heldAsks(state.board);
      if (first) resend(); else resendOnce();
      if (answer.since === undefined) B.fillBoard({ whole: true });
      if (!loaded) {
        endBroughtBack();
        returnToPlace();
        loaded = true;
        runPending();
        pending = null;
      }
      B.site.syncBadge();
      // A patch up to the number it came from brought nothing, so the saved copy lacks nothing for it.
      if (answer.since === undefined) B.saveCopySoon(); else if (answer.version !== answer.since) B.saveCopyLater();
      return true;
    }

    // An owner tap that saves something (docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md): the events POST
    // answers once the server has recorded the tap, with the board as the tap left it, which lands as a load of its own,
    // so the tap needs no reload (docs/adr/2026-11-03-0500-every-owner-tap-the-server-can-apply-draws-at-once.md); it names
    // the version on screen, so the answer is a patch from it. Nothing draws
    // before that answer. answered() runs once it comes, before its board lands. A refusal throws, carrying the
    // server's reason for failed. signal aborts it (ui.js sendWithin), and
    // is an outbox's, which sends one a restart turned away again itself; any other goes again here. keepalive lets it
    // outlive the page. made: when the owner made it, which its line in a thread keeps. setting: what it sets
    // (app-outbox.js settingOf), so the answer says already and changes nothing where that was changed since.
    /** @param {string} kind @param {any} data @param {(() => void) | null} [answered] @param {{signal?: AbortSignal, keepalive?: boolean, made?: string, setting?: string}} [options] */
    async function send(kind, data, answered = null, { signal, keepalive, made, setting } = {}) {
      const post = () => B.site.send(kind, { ...data, ...(state.view === 'fresh' ? { since: state.board.version } : {}) }, { signal, keepalive, made, setting });
      const out = await (signal ? post() : globalThis.BoardUI.throughRestart(post));
      if (!B.alive()) return out;
      answered?.();
      B.landed();
      if (!land(out.board, B.boardLoad = (B.boardLoad || 0) + 1)) await boardAfter(out.board.version);
      return out;
    }

    // A board that reload raced the POST left the tap's own board unlanded (land): the tap is not drawn until a board
    // numbered at least as high is, so send waits for one, and a tap's spinner with it (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md).
    async function boardAfter(version) {
      for (let tries = 0; tries < 3 && B.alive() && !(state.view === 'fresh' && state.board.version >= version); tries++) await (reloading || loadBoard({ via: 'signal' }));
    }

    // The server signals each change to what the board reads, through the shell, and the board reloads at once
    // (docs/adr/2026-10-29-1639-the-board-reloads-on-a-change-signal.md). The down-check, the fallback and the offline
    // check, runs only while the shell's stream is down (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
    let reloading = null;
    let reloadAgain = false;
    let signalMissed = false;
    // A signal that comes while one of these loads is out, the first included, brings one more once it ends.
    function loadInTurn(via) {
      reloading = loadBoard({ via }).finally(() => {
        reloading = null;
        if (reloadAgain && B.alive()) { reloadAgain = false; signalled(); }
      });
    }
    function signalled() {
      if (document.hidden) { signalMissed = true; return; }
      if (reloading) { reloadAgain = true; return; }
      loadInTurn('signal');
    }

    // The toast for a tap the server refused, with its reason, or that never reached it.
    const failed = (e) => B.toast(e?.reason || 'That didn’t go through. Is the host awake?');
    // A tap's change no board has shown in BoardUI's PENDING_LATE_MS (ui.js pending): the board reloads once and the button rests.
    function stillWaiting() {
      if (!B.alive()) return;
      B.toast('Still waiting on the board');
      signalled();
      render();
    }
    // A tap that moves a card or asks for an agent (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md):
    // spinUntil(button, {send, shows}) runs send() and spins button (BoardUI.waitOn) until shows()
    // holds or send() fails, whichever comes first. shows() is asked after every board render and thread load, and once
    // send() resolves; it compares with what the tap saw, so a board from before the tap never ends the spinner. Sixty
    // seconds without it once send() resolved runs stillWaiting. quiet: a card tap, whose thread line spins, so button is only disabled
    // (BoardUI.waitOn quiet). → send()'s promise, so the caller still hears its answer or refusal.
    function spinUntil(button, { send, shows, quiet = false }) {
      let rest;
      const shown = new Promise((resolve) => { rest = resolve; });
      const check = () => { if (shows()) rest(); };
      showing.add(check);
      const sent = send();
      const late = sent.then(() => { check(); return BoardUI.pending.within(shown, stillWaiting); }, rest);
      BoardUI.waitOn(button, Promise.race([shown, late]).finally(() => showing.delete(check)), { quiet });
      return sent;
    }
    function checkShown() { for (const check of [...showing]) check(); }
    Object.assign(B, { render, focusCard, loadBoard, send, failed, stillWaiting, spinUntil, checkShown, reload: signalled });
    B.headerWired();
    B.on(document, 'visibilitychange', () => {
      if (document.hidden) return;
      // Cards that moved while the page was hidden stay open, Done included: it is no reload.
      state.laneOf = new Map();
      if (signalMissed) { signalMissed = false; signalled(); } else loadBoard();
    });
    if (!B.returning) readFragment();
    B.readCopy().then((copy) => { saved = copy; paintCopy(); });
    loadInTurn('poll');
    B.signal?.(signalled);
    B.grew?.(B.askLogs);
    // The board's change signal reloads it; the page's down-check does too while the stream is down
    // (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
    B.whileDown(B.streaming, loadBoard);
  }

  return { part, create, page };
})();
