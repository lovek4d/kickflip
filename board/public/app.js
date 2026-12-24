// The board view. Each app-*.js file registers a part with BoardView.part((B) => …); BoardView.create(root, site, opts)
// builds one board's B over its root element and its site root (such as '/hub-orchestrator', through ClaudeSite.site),
// and mount() runs the parts in load order, then renders the board from /api/board and per-item threads from
// /api/thread. Actions go out as events through B.site.send (each wakes Claude). Parts add listeners, intervals,
// timers and unmount steps only through B.on, B.every, B.later and B.atUnmount, so unmount() undoes
// them all and no board's state outlives its view but what B.keep keeps for its next mount in this page.
// BoardView.markup({title}) is the root's inner HTML. BoardView.page(root, site, run) gives a board's other views
// (view-*.js) the same site, $ and recorders.
// opts, from the app shell (shell.js):
//   signal(fn) → off   calls fn on each change signal for this board, from the hub's one stream
//   streaming() → bool true while that stream is open, when the page's down-check rests
//   popped             whether the browser's Back or forward opened this view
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
  // A reload keeps each board's open cards and place: this tab's sessionStorage takes them as the page hides or goes (a
  // phone drops a hidden page with no pagehide), marking the history entry, and a reload, or a load of a marked entry,
  // seeds `places` from them. `reloaded` marks a seeded place, and `returns` the board the reload is of, whose address
  // opens no card.
  const RELOAD_KEY = 'boardPlaces';
  const reloadKept = ({ openItems, lanes, threads, y, tops }) => ({ openItems, lanes, threads, y, tops });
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
  globalThis.addEventListener?.('pagehide', keepForReload);
  globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.hidden) keepForReload(); });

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
    // board is the last /api/board; fresh the
    // header's time, ui-header.js nextFresh's {at, sig}.
    const state = {
      board: null,
      fresh: null,
      // The open cards, by key.
      openItems: new Set(place?.openItems),
      // Each card's lane as last drawn, to see which cards moved.
      laneOf: new Map(),
      threadCache: new Map(),
      // Each card's notes by key, which the board's sync keeps (app-reader.js takeNotes, notesFill).
      notesCache: new Map(),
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
    const signal = opts.signal ? (fn) => { if (B.alive()) B.own(opts.signal(fn)); } : null;
    // B.keep(fn): a part adds fn() → {…} to what the board keeps as it unmounts, read before any part's unmount step.
    const keepers = [];
    const keep = (fn) => { if (B.alive()) keepers.push(fn); };
    // returning: a reload, or Back or forward to a board this page kept, returns the owner to it, so its address opens
    // no card (readFragment).
    Object.assign(B, { store, state, signal, streaming: opts.streaming || (() => false), pause: opts.pause, restart: opts.restart, away: opts.away, faults: opts.faults, place, keep, returning: Boolean(place && (opts.popped || place.returns)) });

    function mount() {
      if (B.alive()) return;
      begin();
      // Copies, as a fetch the left board still has out fills its own.
      keep(() => ({ openItems: [...state.openItems], found: { ...state.found, cards: [...state.found.cards] },
        archived: { ...state.archived, cards: [...state.archived.cards], linked: [...state.archived.linked] } }));
      B.drafts = BoardDrafts.create(B);
      // The questions' unsent picks and notes (ui-questions.js questionDrafts) save as a box loses focus and as the page hides.
      const { questionDrafts } = BoardUI;
      questionDrafts.use(B.site);
      B.on(B.root, 'focusout', () => questionDrafts.flush());
      BoardDraftBox.onHide(B, () => questionDrafts.flush(true));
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
    B.atUnmount(() => { painted(); synced(); });
    function lift() {
      B.root.classList.remove('loading');
      hold();
      slowLine();
      painted();
    }

    // The spinUntil taps waiting for their change to show.
    const showing = new Set();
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
      const moved = new Set(items.filter((i) => i.key !== typing && state.openItems.has(i.key) && state.laneOf.get(i.key) !== undefined && state.laneOf.get(i.key) !== i.lane).map((i) => i.key));
      for (const key of moved) state.openItems.delete(key);
      state.laneOf = new Map(items.map((i) => [i.key, i.lane]));
      steady(() => {
        B.renderHeader(d);
        B.renderBuild();
        B.renderWaits(d);
        B.paintMain();
        B.renderMainLog(d.main, load);
        // setHTML reopens a card whose toggle hasn't fired yet, so a moved card is closed at once.
        for (const el of $$('details.item[open]')) {
          if (moved.has(el.dataset.key)) BoardUI.closeDetails(el); else state.openItems.add(el.dataset.key);
        }
        B.takeMarks(d.items);
        B.drafts.take(d.drafts, d.items.map((i) => i.key));
        BoardUI.questionDrafts.take(d.drafts);
        for (const it of d.items) if (state.openItems.has(it.key)) markSeen(it);
        // An open card's thread is renderThread's (app-threads.js), so a lane repaint leaves it as it is.
        const strips = B.captureStrips();
        setHTML($('#lanes'), B.lanesHtml(d, items), { keep: '[data-thread]' });
        for (const key of state.openItems) if (state.threadCache.has(key)) B.renderThread(key, state.threadCache.get(key));
        B.moveStrips(items, strips);
        B.renderPane(d, items);
        B.renderLinked();
        B.renderTagBanner();
        B.renderFilterBanner();
        B.keepCardMenu();
        B.renderNew(d);
        B.refreshNotes();
        B.refreshQuestions();
      });
      lift();
      B.flashChanged();
      B.signCards(load);
      checkShown();
    }

    // A Done, Merge or bump entering or leaving the outbox redraws the lanes at once, the card as the tap has it or,
    // refused, back as it was.
    // A card whose questions all have a sent answer set in the answer outbox draws answered the same way.
    const drawn = (d) => BoardUI.answered(BoardUI.tapped(d.items, store.get('outbox', [])), store.get(BoardUI.ANSWER_OUTBOX, []), d.owner);
    const tapSign = (items, board) => JSON.stringify(items.filter((i, n) => i !== board[n]).map((i) => [i.key, i.sending, i.notSent, i.action?.kind, i.questions?.open]));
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
    // #review=<PR number> opens that review in the Auto Review lane (app-lanes.js openReview), as a held review's push does.
    // #selectedCard=<file>/<id> (or the older #item=) opens that card (focusCard); push notifications link here, with &reply to land in the thread's reply box
    // (docs/adr/2026-10-29-1639-a-push-lands-where-the-owner-answers.md).
    // #show=<box>,… sets the board filter to show only those boxes (app-lanes.js showOnly), as a needs-you push does, and
    // leaves the address (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md).
    // What the address named before the board's first load, {review} or {key, reply}: the saved copy tries it and keeps
    // it, and the first load runs it again and drops it.
    let pending = null;
    let loaded = false;
    function readFragment() {
      const { selectedCard, review, reply, show } = AppRouter.fragmentOf(location.hash);
      if (show) { B.saveFragment({}); B.showOnly(show); }
      if (review) {
        if (!loaded) pending = { review };
        if (state.board) B.openReview(review);
      } else if (selectedCard) focusCard(selectedCard, { reply });
    }
    function runPending() {
      if (pending?.review) B.openReview(pending.review);
      else if (pending) focusCard(pending.key, pending);
    }
    // A board this page left goes back to where the owner left it once it first renders, unless a fresh link, not Back,
    // names a card ([a board's view state lives in its place](docs/adr/2026-12-17-1815-a-boards-view-state-lives-in-its-place.md)).
    const returnToPlace = () => B.restorePlace({ linked: Boolean(pending) });
    // A card left open that the board no longer holds, a Done card the archive took, is fetched back after a reload.
    function reopenArchived() {
      for (const key of state.openItems) {
        if (state.board.items.some((i) => i.key === key)) continue;
        B.fetchArchived(key).then((card) => { if (card && B.alive()) render(); }, () => {});
      }
    }
    // Every way to a card goes here: a link, a push, a pick in the pane or the search, and the address on load. Opens
    // card key, moved or not, and lands the page on it (app-core.js land), the address naming it; reply lands in its
    // thread's reply box. A card not on the board is a Done card the archive holds, fetched by its key and opened in
    // Done (app-lanes.js fetchArchived), else a notice says so. A task still in New goes to its New strip row
    // (docs/adr/2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md); a card the filters or
    // the search hide asks to reset them. Before the first load the card is pending, and a card the saved copy lacks
    // waits for it.
    function focusCard(key, { reply = false } = {}) {
      if (!loaded) pending = { key, reply };
      if (!state.board) return;
      key = BoardUI.record(state.board.moved, key) || key;
      const it = [...state.board.items, ...state.archived.cards, ...state.archived.linked].find((i) => i.key === key);
      if (it) show(it, reply);
      else if (loaded) fromArchive(key, reply);
    }
    async function fromArchive(key, reply) {
      let card;
      try { card = await B.fetchArchived(key); } catch (e) { failed(e); return; }
      if (!B.alive()) return;
      if (card) { show(card, reply); return; }
      B.saveFragment({ selectedCard: null });
      B.notice(`There is no task ${key} on this board, nor in its Done archive.`);
    }
    function show(it, reply) {
      B.saveFragment({ selectedCard: it.key });
      if (it.isNew) {
        showNew(it);
        return;
      }
      // The address stays until the owner answers; a no drops the card from it. The saved copy leaves the asking to
      // the first load.
      if (B.hiddenOnBoard(it)) {
        if (loaded) showHidden(() => show(it, reply), () => B.saveFragment({ selectedCard: null }));
        return;
      }
      state.openItems.add(it.key);
      const s = store.get('lanes', {}); s[it.lane] = true; store.set('lanes', s);
      render();
      const el = $(`details.item[data-key="${CSS.escape(it.key)}"]`);
      if (!el) { if (loaded) unshown(it); return; }
      B.land(el);
      if (reply) focusReply(it.key);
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
      if (shut) {
        store.set('lanes', { ...store.get('lanes', {}), new: true });
        shut.open = true;
      }
      B.scrollInto(row(), { block: 'center' });
      B.highlight(row());
    }
    // A card on the board that drew nowhere: a notice says so, and the address drops it.
    function unshown(it) {
      B.saveFragment({ selectedCard: null });
      B.notice(`Task ${it.ref || it.key} is on this board but couldn't be shown.`);
    }
    // A tap that opens card key: a new address adds a Back entry and its hashchange opens the card; the address already
    // naming it fires none, so the card opens here.
    function openCard(key) {
      const hash = `#selectedCard=${encodeURIComponent(key)}`;
      if (location.hash === hash) focusCard(key); else location.hash = hash;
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
    // The thread loads after the card opens, so its reply box is waited for, briefly. iOS shows no keyboard for a
    // focus that no tap started, so the box is also brought into view: one tap on it then types.
    function focusReply(key, tries = 20) {
      const ta = $(`form[data-reply="${CSS.escape(key)}"] textarea`);
      if (!ta) { if (tries > 0) B.later(150, () => focusReply(key, tries - 1)); return; }
      ta.scrollIntoView({ block: 'center' });
      ta.focus({ preventScroll: true });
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
        state.threadCache.clear();
        state.notesCache.clear();
        B.setView(null);
        return;
      }
      copyDrawn();
      if (down) { clearDown(); B.linkDown(); }
    }
    function drawCopy(copy, old) {
      state.oldCopy = old;
      state.board = copy.board;
      for (const [key, msgs] of Object.entries(copy.threads)) state.threadCache.set(key, msgs);
      for (const [key, notes] of Object.entries(copy.notes)) state.notesCache.set(key, notes);
      state.owes = copy.owes;
      state.fresh = { at: copy.savedAt, sig: null };
      B.setView('fresh');
      render();
      // The saved copy's lanes are not a lane change seen live: a card that moved while the page was closed stays open.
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
    const resend = () => { resent = true; B.resendOutbox(); B.resendAnswers(); };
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
        else { B.linkUp(); resendOnce(); }
        boardIn();
        landed = true;
      } catch (e) {
        boardIn();
        B.linkDown();
        if (state.view !== 'fresh' && B.alive()) showDown(BoardUI.downOf(e.answer || null));
      }
      B.fillBoard().then(synced);
      await Promise.all(threads);
      if (landed) B.landed();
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
    }
    function clearDown() {
      state.down = null;
      $('#downLanding').hidden = true;
      B.root.classList.remove('down');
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

    // A board from the server, a load's or an events POST's, or a patch from the board on screen (ui-patch.js). One built
    // before the board on screen leaves it as it is, so a slow load can't undo a newer one; a newer patch from a board
    // no longer on screen, which another answer replaced meanwhile, reloads instead. A patch's threads and notes go into
    // their caches before the board draws; a whole board, which carries neither, is followed by the answers that do
    // (app-snapshot.js fillBoard). → whether it landed
    function land(answer, load) {
      if (state.view === 'fresh' && state.board && answer.generatedAt < state.board.generatedAt) return false;
      const board = answer.since === undefined ? answer : BoardUI.applyPatch(state.view === 'fresh' ? state.board : null, answer);
      if (!board) { signalled(); return false; }
      const first = state.view !== 'fresh';
      state.board = board;
      state.oldCopy = false;
      if (answer.since !== undefined) {
        B.takeThreads(answer.threads || {});
        B.takeNotes(answer.notes || {});
      }
      if (state.down) clearDown();
      B.setView('fresh');
      B.linkUp();
      try { render(load); } catch (e) { drawFailed(e); return true; }
      B.heldAsks(state.board);
      if (first) resend(); else resendOnce();
      if (answer.since === undefined) B.fillBoard({ whole: true });
      if (!loaded) {
        returnToPlace();
        loaded = true;
        runPending();
        pending = null;
        if (B.place?.reloaded) reopenArchived();
      }
      B.site.syncBadge();
      B.saveCopySoon();
      return true;
    }

    // An owner tap that saves something (docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md): the events POST
    // answers once the server has recorded the tap, with the board as the tap left it, which lands as a load of its own,
    // so the tap needs no reload (docs/adr/2026-11-03-0500-every-owner-tap-the-server-can-apply-draws-at-once.md); it names
    // the version on screen, so the answer is a patch from it. Nothing draws
    // before that answer. answered() runs once it comes, before its board lands. A refusal throws, carrying the
    // server's reason for failed. signal aborts it (ui.js sendWithin).
    async function send(kind, data, answered = null, { signal } = {}) {
      const out = await B.site.send(kind, { ...data, ...(state.view === 'fresh' ? { since: state.board.version } : {}) }, { signal });
      if (!B.alive()) return out;
      answered?.();
      B.landed();
      if (!land(out.board, B.boardLoad = (B.boardLoad || 0) + 1)) await boardAfter(out.board.generatedAt);
      return out;
    }

    // A board that reload raced the POST left the tap's own board unlanded (land): the tap is not drawn until a board
    // made after it is, so send waits for one, and a tap's spinner with it (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md).
    async function boardAfter(generatedAt) {
      for (let tries = 0; tries < 3 && B.alive() && !(state.view === 'fresh' && state.board.generatedAt >= generatedAt); tries++) await (reloading || loadBoard({ via: 'signal' }));
    }

    // The server signals each change to what the board reads, through the shell, and the board reloads at once
    // (docs/adr/2026-10-29-1639-the-board-reloads-on-a-change-signal.md). The down-check, the fallback and the offline
    // check, runs only while the shell's stream is down (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
    let reloading = null;
    let reloadAgain = false;
    let signalMissed = false;
    function signalled() {
      if (document.hidden) { signalMissed = true; return; }
      if (reloading) { reloadAgain = true; return; }
      reloading = loadBoard({ via: 'signal' }).finally(() => {
        reloading = null;
        if (reloadAgain) { reloadAgain = false; signalled(); }
      });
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
    // seconds without either runs stillWaiting. quiet: a card tap, whose thread line spins, so button is only disabled
    // (BoardUI.waitOn quiet). → send()'s promise, so the caller still hears its answer or refusal.
    function spinUntil(button, { send, shows, quiet = false }) {
      let rest;
      const shown = new Promise((resolve) => { rest = resolve; });
      const check = () => { if (shows()) rest(); };
      showing.add(check);
      const sent = send();
      sent.then(check, rest);
      BoardUI.waitOn(button, BoardUI.pending.within(shown, stillWaiting).finally(() => showing.delete(check)), { quiet });
      return sent;
    }
    function checkShown() { for (const check of [...showing]) check(); }
    Object.assign(B, { render, focusCard, openCard, loadBoard, send, failed, stillWaiting, spinUntil, checkShown, reload: signalled });
    B.headerWired();
    B.on(document, 'visibilitychange', () => {
      if (document.hidden) return;
      // Cards that moved while the page was hidden stay open, as on a reload.
      state.laneOf = new Map();
      if (signalMissed) { signalMissed = false; signalled(); } else loadBoard();
    });
    if (!B.returning) readFragment();
    B.readCopy().then((copy) => { saved = copy; paintCopy(); });
    loadBoard();
    B.signal?.(signalled);
    // The board's change signal reloads it; the page's down-check does too while the stream is down
    // (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
    B.whileDown(B.streaming, loadBoard);
  }

  // The board search's magnifier and its bar under the header (app-search.js). The header's is drawn 20px at stroke 1.8
  // in the same 26px button as refresh, as its circle fills less of its box than refresh's arrows do, so their ink
  // matches (docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md).
  const MAGNIFIER = (size, stroke = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
  const searchButton = `<button class="ghost icon" id="searchOpen" type="button" aria-label="Search tasks" title="Search tasks (press f twice or /)" aria-controls="searchBar" aria-expanded="false">${MAGNIFIER(20, 1.8)}</button>`;
  const searchBar = `<div id="searchBar" class="search-bar" role="search" hidden>${MAGNIFIER(16)}`
    + '<input id="searchField" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Search tasks" aria-label="Search tasks">'
    + '<span class="search-hint" aria-hidden="true">↵ open · esc close</span>'
    + '<button type="button" class="ghost icon search-clear" data-search-clear aria-label="Clear search" title="Clear search (Esc)">✕</button></div>';
  // The pane's toggle, at the header's far right; app-pane.js sets its state.
  const paneToggle = '<button class="ghost icon pane-toggle" id="paneToggle" type="button" aria-label="Right pane" aria-controls="boardPane"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect class="pane-fill" x="13" y="4" width="8" height="16" rx="2" fill="currentColor" stroke="none"/><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M13 4v16"/></svg></button>';
  function markup({ title = '' } = {}) {
    return `${BoardUI.header({ lead: 'logo', title, logoSrc: '/_hub/kickflip.png', moon: true, navAfter: `${searchButton}${paneToggle}`, titleMenu: '<div id="boardMenu" class="board-menu" role="menu" aria-labelledby="boardMenuOpen" hidden></div>' })}
<div class="split">
<div id="boardLoading" class="board-loading" role="status"><svg class="board-loading-moon" width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HubUI.TILE_PATHS.moon}</svg>
  <h2 class="board-loading-name">${BoardUI.esc(title)}</h2><p class="board-loading-line">Loading board...</p><p class="board-loading-slow" hidden>The host is slow to answer.</p></div>
<main>
  ${searchBar}
  <section id="setup" class="setup" aria-live="polite" hidden></section>
  <section id="faultLines" class="hub-view" aria-label="Hub faults" hidden></section>
  <section id="pauseBanner" class="hub-view" hidden></section>
  <section id="linkedBanner" class="hub-view" hidden></section>
  <section id="tagBanner" class="hub-view" hidden></section>
  <section id="filterBanner" class="hub-view" hidden></section>
  <div id="tryMain"></div>
  <section id="newStrip" class="new-strip" aria-label="New" hidden></section>
  <div id="lanes"></div>
  <div id="downLanding" hidden></div>
</main>
<div class="col-handle" data-col="pane" role="separator" aria-orientation="vertical" aria-label="Resize the pane" tabindex="0"></div>
<aside id="boardPane" class="board-pane" aria-label="Pane"></aside>
</div>
<div id="cardMenu" class="card-menu" role="menu" hidden></div>
${BoardNewTask.markup()}
<dialog id="mainLogSheet" class="sheet" aria-labelledby="mainLogTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'mainLogTitle', title: '', close: 'id="mainLogClose"' })}
    <p id="mainLogSource" class="main-log-source muted small"></p>
    <pre id="mainLogLines" class="main-log-lines" tabindex="0" aria-label="Main’s build log"></pre>
    <p id="mainLogReason" class="small" role="status" hidden></p>
    <div class="main-log-actions"><button type="button" class="primary" id="mainLogRetry">Retry</button></div>
  </div>
</dialog>
<dialog id="holdSheet" class="sheet hold-sheet" aria-labelledby="holdTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'holdTitle', title: '', close: 'id="holdClose"', focus: true })}
    <p id="holdLede" class="hold-lede muted"></p>
    <div id="holdPicker"></div>
  </div>
</dialog>
<dialog id="waitsSheet" class="sheet waits-sheet" aria-labelledby="waitsTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'waitsTitle', title: '', close: 'id="waitsClose"' })}
    <div id="waitsBody"></div>
  </div>
</dialog>
<dialog id="readerSheet" class="sheet reader-sheet" aria-labelledby="readerTitle">
  <div class="reader-head"><h2 id="readerTitle"></h2><span class="reader-live" title="live" hidden></span><span class="reader-ref"></span><span class="reader-tools"></span><button type="button" class="ghost" data-reader="close" aria-label="Close">✕</button></div>
  <div class="reader-body" tabindex="0"></div>
  <button type="button" class="reader-new" data-reader="end" hidden></button>
</dialog>
<dialog id="buildSheet" class="sheet reader-sheet" aria-labelledby="buildTitle">
  <div class="reader-head"><h2 id="buildTitle">Build</h2><span class="reader-live" title="building" hidden></span><span class="reader-ref"></span><button type="button" class="ghost" data-build-close aria-label="Close">✕</button></div>
  <div class="reader-body" tabindex="0"></div>
  <div class="build-foot"></div>
</dialog>
${BoardQuestionsSheet.markup(' id="questionsSheet" aria-label="questions"')}
<dialog id="lightbox" class="lightbox" aria-labelledby="lightboxName">
  <div class="lightbox-head"><b id="lightboxName" class="lightbox-name"></b><button type="button" class="ghost" data-lightbox="close" aria-label="Close">✕</button></div>
  <img alt="">
  <div class="lightbox-nav"><button type="button" class="ghost" data-lightbox="prev" aria-label="Previous image">‹</button><span class="lightbox-at"></span><button type="button" class="ghost" data-lightbox="next" aria-label="Next image">›</button></div>
</dialog>
<dialog id="joinSheet" class="sheet join-sheet" aria-labelledby="joinTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'joinTitle', title: 'Join in terminal', close: 'id="joinClose"' })}
    <div id="joinBody"></div>
  </div>
</dialog>
<dialog id="pauseSheet" class="sheet" aria-labelledby="pauseTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'pauseTitle', title: 'Pause board', close: 'id="pauseClose"' })}
    <div id="pauseBody"></div>
  </div>
</dialog>
<dialog id="linksSheet" class="sheet" aria-labelledby="linksTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'linksTitle', title: 'Hub links', close: 'id="linksClose"' })}
    <div id="linksList"></div>
  </div>
</dialog>`;
  }

  return { part, create, page, markup };
})();
