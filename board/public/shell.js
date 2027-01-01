// The app shell (app.html; docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md): the sidebar, mounted once, beside one view at a
// time. A board's view is BoardView (app.js),
// the Hub page AppViews.hub with its settings modals, and every other page AppViews.frame. Board Settings mounts over the board
// as a modal. Each page is {className, title(view, {siteTitle}), markup(view, {siteTitle}), create(root,
// siteRoot, ctx)}; a hub page's siteRoot is /_hub. Following a link to any of them, the sidebar's included, swaps the
// view in place through router.js; a link to anything that isn't a page loads it. Leaving a view whose root holds
// [data-dirty], an unsaved edit, asks first. The shell holds the hub's one stream, /_hub/stream
// (hub/stream.mjs): `change {route}` signals the open board and catches up the saved copy of any other (keepFresh),
// `sidebar` repaints the sidebar and `load` keeps the host's load current (load-copy.js). A board the shell
// leaves is unmounted, and paints live from its saved copy when it comes back
// (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md).
// A push tap reaches it from hub/sw.js as {open: url}, and a page framed inside it hands it a view's URL through
// AppShell.open(url, {frames}) → true when the shell shows it in place; frames false refuses a frame view.
// AppShell.reload() reloads the app past the shell the service worker keeps.
window.AppShell = (function () {
  const LAST_KEY = 'hub:lastBoard';
  const DATA_KEY = 'hub:sidebar';
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  let opener = null;
  const open = (url, opts) => Boolean(opener?.(url, opts));
  let bootCode = null;
  let updateReady = false;
  let sidebar = null;
  function codeSeen(hash) {
    if (!hash) return;
    if (!bootCode) { bootCode = hash; return; }
    if (hash !== bootCode && !updateReady) { updateReady = true; sidebar?.setUpdate('ready'); }
  }

  async function reload() {
    const controller = navigator.serviceWorker?.controller;
    if (controller) await /** @type {Promise<void>} */ (new Promise((resolve) => {
      const channel = new MessageChannel();
      const done = () => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); resolve(); };
      const timer = setTimeout(done, 1000);
      channel.port1.onmessage = done;
      try { controller.postMessage({ forget: 'shell' }, [channel.port2]); } catch { done(); }
    }));
    // Only this reload starts at the top: iOS put the old offset back once the page had grown and left that area unpainted until a scroll
    // (docs/adr/2026-11-06-1100-the-shell-turns-off-scroll-restoration.md). pagehide gives ordinary reloads their restore back.
    history.scrollRestoration = 'manual';
    addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; }, { once: true });
    setTimeout(() => location.reload(), 0);
  }

  // docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
  // The settings' and the hub page's scripts, those app.html marks data-late, in the bundle hub/bundle.mjs linkBundles
  // names; a page that lists its files one by one has them already. → a promise of them, shared until a load fails.
  /** @type {Promise<void> | null} */
  let late = null;
  function loadLate() {
    late ||= /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
      const named = document.getElementById('lateScripts');
      if (!named) { resolve(); return; }
      const script = document.createElement('script');
      script.src = named.getAttribute('src');
      script.onload = () => resolve();
      script.onerror = () => { late = null; reject(new Error('The settings scripts did not load')); };
      document.head.append(script);
    }));
    return late;
  }
  const needsLate = (view) => ['settings', 'hub'].includes(view.kind) && !AppViews[view.kind];

  // docs/adr/2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md
  // An iPhone's Home Screen app can leave the view slid over the page once the keyboard has closed (WebKit bug 297779):
  // the page then goes back by as far as iOS slid it, so the owner's own scrolling while typing stays. Only the view's
  // height says whether a keyboard is up, since a box in a frame gives this page no focus event.
  function goBackAfterKeyboard(view) {
    // Where the page last stood with no keyboard up, and how far iOS has slid it from there for the one up now: by the
    // view, and by the page under it too once the view can slide no further. Read as the view slides, so what else scrolls
    // the page stays. Once the owner's finger moves, what moves the page is theirs, and the slide stays as it was.
    let rest = /** @type {number | null} */ (scrollY);
    let slid = 0;
    let offset = 0;
    let theirs = false;
    const forget = () => { slid = 0; offset = 0; theirs = false; };
    // → whether a keyboard is up.
    const read = () => {
      if (!globalThis.BoardUI.keyboardUp(window)) {
        if (!view.offsetTop) rest = scrollY;
        return false;
      }
      if (!theirs && rest !== null && view.offsetTop !== offset) { offset = view.offsetTop; slid = scrollY - rest; }
      return true;
    };
    addEventListener('scroll', read, { passive: true });
    view.addEventListener('scroll', read);
    view.addEventListener('resize', () => {
      if (read()) return;
      // With no place to go back to, after a turn, only what is left of the slide goes.
      const back = rest === null ? view.offsetTop : slid;
      if (/** @type {any} */ (navigator).standalone && back && view.offsetTop > 0 && !(view.scale >= 1.05)) scrollTo(0, scrollY - back);
      forget();
    });
    addEventListener('touchmove', () => { if (globalThis.BoardUI.keyboardUp(window)) theirs = true; }, { capture: true, passive: true });
    // A turn of the phone: a place on the page at the other width is none to go back to.
    globalThis.BoardUI.onTurn({ start: () => { rest = null; forget(); }, hold: read });
  }

  // [A Home Screen app checks its sizes as it comes back](../../docs/adr/2026-12-31-1620-a-home-screen-app-checks-its-sizes-as-it-comes-back.md)
  // An iPhone's Home Screen app can come back still making room for a keyboard that is gone. 400 ms after the page
  // shows, and again a second later, as iOS can reopen the keyboard by itself, it looks for each way that would show in
  // its sizes and tries to put it right. A return with anything wrong is recorded (Jank.stuck). With a box typed in,
  // under a pinch zoom or in a browser tab, nothing is looked at.
  function repairOnReturn(view) {
    // The tallest the page has stood at each width.
    const tallest = new Map();
    const measure = () => {
      const height = globalThis.BoardUI.pageHeight(window);
      tallest.set(innerWidth, Math.max(height, tallest.get(innerWidth) ?? 0));
      return height;
    };
    // → the px each fault is out by: the view slid over the page, the view short of the page, and the page short of the
    // tallest it has stood.
    const faults = () => {
      const height = measure();
      const short = tallest.get(innerWidth) - height;
      return {
        ...(view.offsetTop > 1 ? { slid: view.offsetTop } : {}),
        ...(height - view.height > 100 ? { view: height - view.height } : {}),
        ...(short > 100 ? { page: short } : {}),
      };
    };
    const mayLook = () => !(view.scale >= 1.05) && !globalThis.BoardUI.typingIn(document);
    // The page's sizes, with the foot and height of a box fixed to the bottom and 100dvh high.
    const sizes = () => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;bottom:0;width:0;height:100dvh;visibility:hidden';
      document.body.append(probe);
      const { height: dvh, bottom: foot } = probe.getBoundingClientRect();
      probe.remove();
      const all = { inner: innerHeight, client: document.documentElement.clientHeight, view: view.height, offsetTop: view.offsetTop, pageTop: view.pageTop, dvh, foot, screen: screen.height, tallest: tallest.get(innerWidth) };
      return Object.fromEntries(Object.entries(all).map(([name, px]) => [name, Math.round(px)]));
    };
    // What this return has found, until it is recorded, and the event that first told of the return.
    let found = null;
    let woke = null;
    let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
    function look() {
      if (!mayLook()) return;
      const by = faults();
      const why = Object.keys(by);
      if (!why.length) return;
      found ??= { size: 0, why: [], before: sizes() };
      found.size = Math.max(found.size, ...Object.values(by).map(Math.round));
      found.why = [...new Set([...found.why, ...why])];
      if (by.slid) { scrollTo(0, scrollY - by.slid); return; }
      // There and back a frame apart, so that iOS is told of both.
      const at = scrollY;
      scrollTo(0, at ? at - 1 : 1);
      requestAnimationFrame(() => scrollTo(0, at));
    }
    function record() {
      if (found) {
        const { size, ...seen } = found;
        // From iOS 26 the user agent's OS version stands still, and only Safari's, where it is there, moves on.
        const os = / OS ([\d_]+) like Mac/.exec(navigator.userAgent)?.[1];
        const safari = /Version\/([\d.]+)/.exec(navigator.userAgent)?.[1];
        globalThis.Jank.stuck(size, { ...seen, woke, os, safari, ...(mayLook() ? { after: sizes(), left: Object.keys(faults()) } : {}) });
      }
      found = null;
      woke = null;
    }
    function wake(e) {
      if (!(/** @type {any} */ (navigator).standalone)) return;
      clearTimeout(timer);
      if (document.hidden) { record(); return; }
      woke ??= e.type;
      timer = setTimeout(() => {
        look();
        timer = setTimeout(() => {
          look();
          timer = setTimeout(record, 400);
        }, 1000);
      }, 400);
    }
    measure();
    addEventListener('resize', measure);
    document.addEventListener('visibilitychange', wake);
    addEventListener('pageshow', wake);
    addEventListener('focus', wake);
  }
  if (window.visualViewport) {
    goBackAfterKeyboard(window.visualViewport);
    repairOnReturn(window.visualViewport);
  }

  // The app shell around this page when it is framed in one.
  function outer() {
    try { return window.top !== window && typeof window.top.AppShell?.open === 'function' ? window.top.AppShell : null; } catch { return null; }
  }

  async function start() {
    // A frame that lands on a view's URL, such as a framed page's link back to its card, shows it in the shell around it.
    if (outer()?.open(location.href, { frames: false })) return;
    let data = null;
    try { data = JSON.parse(document.getElementById('sidebarData')?.textContent || 'null'); } catch { data = null; }
    // The board server's copy of the shell, for a load the hub forwards, carries no sidebar data.
    if (!data) {
      try { const r = await fetch('/_hub/sidebar.json', { cache: 'no-store' }); if (r.ok) data = await r.json(); } catch { /* the cached copy */ }
    }
    // A stored sidebar's code says nothing about the shell that booted, so it adopts the next live hash.
    bootCode = data?.code || null;
    // A shell the service worker saved has an older sidebar written into it than the copy this device kept.
    const kept = read(DATA_KEY);
    if (!data || kept?.stamp > data.stamp) data = kept;
    sidebar = Sidebar.mount({ data, poll: false, reload, open: (href) => { if (!open(href)) location.assign(href); } });
    const boards = () => new Set((data?.sites || []).filter((s) => s.board).map((s) => s.route));
    const viewAt = (href) => AppRouter.viewOf(href, { boards: boards() });
    const titleOf = (route) => [...(data?.sites || []), ...(data?.starting || [])].find((s) => s.route === route)?.title || route;

    // route → the views' listeners of one signal of the stream's; a view subscribes through what on(route) gives, as
    // BoardView.create's signal and grew.
    function listenersOf() {
      const listeners = new Map();
      return {
        on: (route) => (fn) => {
          if (!listeners.has(route)) listeners.set(route, new Set());
          listeners.get(route).add(fn);
          return () => listeners.get(route)?.delete(fn);
        },
        tell(route) { for (const fn of listeners.get(route) || []) fn(); },
      };
    }
    const { on: signalFor, tell: changed } = listenersOf();
    const { on: grewFor, tell: grew } = listenersOf();
    let current = null;
    // A sidebar from the stream or a fetch, unless the hub stamped it lower than the one here.
    function takeSidebar(next) {
      if (next.stamp < data?.stamp) return;
      data = next;
      codeSeen(data.code);
      sidebar.setData(data);
      current?.v?.B?.renderStatus?.();
    }

    // docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md
    // Every board the sidebar lists but the shell shows keeps its saved copy current in the background: on app open, once
    // the board on screen has all of its own (background), and from then on that board's change event, at most once a
    // minute each. A board on screen saves its own copy. app.html's boot asks since the number in copyVersion, so that
    // follows the save.
    const SHAPE = document.documentElement.dataset.shape;
    // The hub page's and its settings' answers, the devices' list among them, which app open also refills after an update
    // that changes the shape (BoardUI.pageCopy.refill).
    const ui = BoardUI;
    const HUB_PAGES = ['/_hub/api/hub', '/_hub/api/settings', '/_hub/devices'];
    ui.loadCopy.read();
    const syncedAt = new Map();
    let othersTurn = false;
    const getJSON = (url) => fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url} ${r.status}`))));
    async function keepFresh(route) {
      if (!othersTurn || !boards().has(route) || (current?.view.kind === 'board' && current.route === route)) return;
      if (Date.now() - (syncedAt.get(route) ?? -Infinity) < 60_000) return;
      syncedAt.set(route, Date.now());
      const key = new URL(`/${encodeURIComponent(route)}/`, location.href).href;
      try {
        const version = await ui.syncCopy(key, SHAPE, getJSON);
        localStorage.setItem(`site:${route}:copyVersion`, JSON.stringify({ shape: SHAPE, version }));
      } catch { /* the copy stays as it was until the next change */ }
    }
    // What readies the device to lose signal, out of the first draw's way: once the first view shows, the service worker,
    // which saves the shell and its files, and the late scripts; once its board has synced (app.js B.painted, B.synced,
    // which no other view has), the host's load, the hub page's answers, the other boards and each board's skills.
    async function background() {
      const { B } = current.v;
      await B.painted;
      // The same URL and scope as hub-kit.js's push registration, so the one registration and its push subscription stay.
      navigator.serviceWorker?.register('/sw.js', { scope: '/' }).catch(() => {});
      loadLate().catch(() => {});
      await B.synced;
      othersTurn = true;
      ui.loadCopy.sync();
      if (data?.sites?.length) {
        const routes = new Set([...data.sites, ...(data.starting || [])].map((s) => s.route));
        ui.followRenames(routes).then(() => ui.dropGone(routes));
      }
      if (current.view.kind !== 'hub') ui.pageCopy.refill(HUB_PAGES, SHAPE, getJSON);
      for (const route of boards()) await keepFresh(route);
      // Read afresh each time the app opens, as nothing tells the page a skill changed.
      for (const route of boards()) await ui.pageCopy.answer(new URL(`/${encodeURIComponent(route)}/api/skills`, location.href).href, SHAPE).catch(() => {});
    }

    // app.html asks for the stream ahead of the first load
    // (docs/adr/2026-12-26-1248-the-page-asks-for-the-stream-before-its-first-load.md). unheard: a change may have gone by
    // unheard, as a load beat the stream or while one was down, so the view shown is signalled as the next one opens.
    // Without app.html's, such as in a frame with no shell around it, the stream follows the first load.
    const stream = /** @type {any} */ (window).HubStream || { source: null, held: [], unheard: true };
    let es = stream.source;
    let tries = 0;
    let retry = null;
    // While the stream is open a view's change signal stands in for its timer
    // (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
    const streaming = () => es?.readyState === 1;
    const heard = {
      open() {
        tries = 0;
        if (stream.unheard) {
          ui.pulsesReturn();
          changed(current.route);
          if (othersTurn) ui.loadCopy.sync();
        }
        stream.unheard = false;
      },
      load(e) { ui.loadCopy.beat(JSON.parse(e.data)); },
      change(e) {
        let d = null;
        try { d = JSON.parse(e.data); } catch { return; }
        if (typeof d?.route === 'string') { changed(d.route); keepFresh(d.route); }
      },
      // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md): a log of
      // the board shown gained something. Any other board's copy takes it on with its next change.
      grew(e) { grew(JSON.parse(e.data).route); },
      // The hub page's signal (hub/stream.mjs); its views are the ones with no route.
      hub() { changed(undefined); },
      sidebar(e) {
        let next = null;
        try { next = JSON.parse(e.data); } catch { return; }
        takeSidebar(next);
      },
      // An EventSource retries a dropped stream by itself, but gives up on an answer that isn't a stream, such as while
      // the hub restarts, so a closed one reopens here with a growing backoff.
      error() {
        stream.unheard = true;
        if (es.readyState !== EventSource.CLOSED) return;
        clearTimeout(retry);
        retry = setTimeout(openStream, Math.min(30000, 1000 * 2 ** tries++)); // poll: stream-reopen
      },
    };
    const listen = (source) => { for (const [type, fn] of Object.entries(heard)) source.addEventListener(type, fn); };
    function openStream() {
      if (!('EventSource' in window) || (es && es.readyState !== EventSource.CLOSED)) return;
      clearTimeout(retry);
      // One closed as the page left says no error.
      if (es) stream.unheard = true;
      es = new EventSource('/_hub/stream');
      listen(es);
    }
    // Hands app.html's stream to the views, once the first one listens: what it said until now, then what it says next.
    function takeStream() {
      if (es) {
        for (const type of Object.keys(heard)) es.removeEventListener(type, stream.hold);
        listen(es);
        for (const e of stream.held.splice(0)) heard[e.type](e);
      }
      openStream();
    }

    // A tap, key or scroll on any page tells the hub the owner is here and which board they see (hub/presence.mjs
    // ownerTracker), at most once a minute while present and on the same board. While away the first one goes at once
    // and the moon goes from this page at the same moment
    // (docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md); a push of a
    // board's news waits unsent while its page beats
    // ([One nightly time replaces quiet hours, and pushes go only unseen](../../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)).
    // The beat carries the page's jumps, slow taps and freezes (jank.js), which make no request of their own here.
    const { Jank } = /** @type {any} */ (window);
    let beatAt = 0;
    let beatRoute;
    const beat = () => {
      const away = Boolean(data?.away);
      const route = current?.route;
      if (!away && route === beatRoute && Date.now() - beatAt < 60_000) return;
      beatAt = Date.now();
      beatRoute = route;
      if (away) { data = { ...data, away: false }; current?.v?.B?.renderStatus?.(); }
      const jank = Jank.take();
      fetch('/_hub/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(route ? { route } : {}), ...(jank.length ? { jank } : {}) }) })
        .then((r) => { if (!r.ok) Jank.giveBack(jank); }, () => { beatAt = 0; Jank.giveBack(jank); });
    };
    for (const type of ['pointerdown', 'keydown', 'scroll']) addEventListener(type, beat, { capture: true, passive: true });

    // docs/adr/2026-11-05-1834-while-typing-the-header-is-a-strip-and-the-send-bar-sits-on-the-keyboard.md
    // While a text field has focus :root.typing is set and page.css disables the floating + (New task); nothing else
    // on the page moves.
    document.addEventListener('focusin', (ev) => {
      document.documentElement.classList.toggle('typing', ev.target.matches?.('textarea, input[type="text"], input:not([type])') ?? false);
    });
    document.addEventListener('focusout', () => document.documentElement.classList.remove('typing'));

    // A view that changed what the sidebar's foot rows say, such as notifications, asks for a fresh copy
    // rather than waiting for the stream's next one.
    async function refreshSidebar() {
      sidebar.checkDevice();
      try {
        const r = await fetch('/_hub/sidebar.json', { cache: 'no-store' });
        if (r.ok) takeSidebar(await r.json());
      } catch { /* the stream brings the next copy */ }
    }

    const scrim = document.getElementById('sidebarScrim');
    let settings = null;
    function removeSettings() {
      if (!settings) return;
      settings.v.unmount();
      settings.root.remove();
      settings = null;
    }
    function dismissSettings() {
      const closing = settings;
      const finish = () => {
        if (settings !== closing) return;
        removeSettings();
        AppRouter.replace(AppRouter.urlOf(current.view));
      };
      if (!settings?.root.querySelector('[data-dirty]')) { finish(); return; }
      BoardDialogs.confirm('Leave without saving? Your unsaved edits here will be lost.').then((leave) => { if (leave) finish(); });
    }
    // Settings that had no copy it could use out of reach opens again once the board answers (settings-answers.js): its sheet alone, over
    // the sheets it was over, with the URL and the board left as they are.
    function reopenSettings() {
      removeSettings();
      showSettings();
    }
    function showSettings() {
      if (settings) return;
      const root = document.createElement('div');
      root.className = 'view-settings';
      root.innerHTML = AppViews.settings.markup({}, { siteTitle: titleOf(current.route) });
      current.root.appendChild(root);
      const v = AppViews.settings.create(root, '/' + encodeURIComponent(current.route), { dismiss: dismissSettings, reload: reopenSettings, open: openHere, sidebarChanged: refreshSidebar, siteTitle: titleOf(current.route), signal: signalFor(current.route) });
      settings = { root, v };
      v.mount();
    }

    function present(view) {
      const hub = view.route === undefined;
      const siteTitle = hub ? 'Hub' : titleOf(view.route);
      document.title = view.kind === 'board' ? siteTitle : AppViews[view.kind].title(view, { siteTitle });
      if (boards().has(view.route)) { try { localStorage.setItem(LAST_KEY, view.route); } catch { /* no storage: `/` opens the start board */ } }
      sidebar.setHere(hub ? new URL(AppRouter.urlOf(view), location.href).pathname.slice(1) : view.route);
    }

    // current: {view, route, root, v}, the router's view shown, its root element and its mounted {B, mount, unmount}.
    function show(view) {
      const modal = view.kind === 'settings';
      if (modal) view = { kind: 'board', route: view.route, hash: '' };
      removeSettings();
      const { route } = view;
      const board = view.kind === 'board';
      const hub = route === undefined;
      const siteTitle = hub ? 'Hub' : titleOf(route);
      const was = current;
      was?.v.unmount();
      const page = board ? null : AppViews[view.kind];
      const root = document.createElement('div');
      root.className = board ? 'view-board' : page.className;
      root.innerHTML = board ? BoardView.markup({ title: siteTitle }) : page.markup(view, { siteTitle });
      if (was) was.root.replaceWith(root); else scrim.after(root);
      const siteRoot = hub ? '/_hub' : '/' + encodeURIComponent(route);
      let v;
      if (board) {
        const mine = () => data?.sites?.find((x) => x.route === route);
        v = BoardView.create(root, siteRoot, { signal: signalFor(route), grew: grewFor(route), streaming, pause: () => data?.pause, context: () => mine()?.ctx, away: () => data?.away, faults: () => data?.faults });
      } else {
        v = page.create(root, siteRoot, { view, siteTitle, boards, open: openHere, toggleSidebar: sidebar.toggle, keydown: sidebar.keydown, pointerdown: sidebar.pointerdown,
          reload: () => go(viewAt(location.href), location.href, { reload: true }), closeSidebar: sidebar.close,
          loaded: (url, title) => { if (current?.v === v) framed(url, title); }, sidebarChanged: refreshSidebar, signal: signalFor(route), streaming });
      }
      current = { view, route, root, v };
      present(view);
      scrollTo(0, 0);
      v.mount();
      if (modal) showSettings();
    }

    // A framed page loaded url in the frame: the top's URL and title follow it, without a history entry of their own,
    // since the frame's navigation made one. Any other view, a board's card page included, shows in the top instead.
    function framed(url, title) {
      const href = AppRouter.addressOf(url);
      const view = viewAt(href);
      if (view && (view.kind !== 'frame' || AppRouter.isCardPage(view, boards()))) { if (!opener(href)) location.replace(href); return; }
      document.title = title;
      if (!view) return;
      history.replaceState(history.state, '', href);
      current.view = view;
      if (view.route !== current.route) { current.route = view.route; sidebar.setHere(view.route); }
    }
    const openHere = (href) => { if (!opener(href)) location.assign(href); };

    // The board follows its own hash, so a link that only moves it keeps the view.
    const sameView = (a, b) => a.kind === b.kind && a.route === b.route && (a.kind !== 'frame' || a.url === b.url);
    const dirty = () => Boolean(current?.root.querySelector('[data-dirty]'));
    addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

    // go(view, href, {reload}): router.js's, with reload for a view's own refresh, which draws the view shown anew.
    // → true, or a promise of whether the view switched once the owner answers about an unsaved edit.
    // A questions URL, the old Waiting on you page's (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md),
    // a task's notes and a board's card page, a prototype or a visual, are no views of their own: every way to one, a
    // link, a push, a hand-off or a cold load, shows the board at its own URL and asks it there. The
    // board opens a question's card under its questions sheet, or with no card shows the Questions filter (app-pane.js
    // focusQuestion), opens a task's card under its notes (app-reader.js focusNotes), and opens a card page in its reader
    // sheet (docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md).
    const inPane = (view) => view?.kind === 'questions' || view?.kind === 'notes' || AppRouter.isCardPage(view, boards());
    // ask(B) → true once the board did what the view asks. A board just shown takes a moment to load, so it is asked
    // again until it has.
    const paneAsk = (view, href) => (view.kind === 'questions' ? (B) => B.focusQuestion?.(view.id)
      : view.kind === 'notes' ? (B) => B.focusNotes?.(view.item)
        : (B) => B.openPage?.(href));
    // A newer ask drops the retries of an older one, so a late retry never sets an earlier pick over the later one.
    let asked = 0;
    function askPane(ask, tries = 50, mine = ++asked) {
      if (mine !== asked || current?.view.kind !== 'board' || ask(current.v.B) || tries <= 0) return;
      setTimeout(() => askPane(ask, tries - 1, mine), 100);
    }
    function go(view, href, { reload = false } = {}) {
      if (!AppRouter.mounted(view)) return false;
      if (needsLate(view)) {
        return loadLate().then(() => go(view, href, { reload }), () => { current.v.B.toast('That didn’t load. Is the host awake?'); return false; });
      }
      if (inPane(view)) {
        const ask = paneAsk(view, href);
        const board = { kind: 'board', route: view.route, hash: '' };
        const boardHref = new URL(AppRouter.urlOf(board), location.href).href;
        // On its own board it only asks the board, which opens its card (app.js focusCard) and writes the URL itself.
        if (current?.view.kind === 'board' && current.route === view.route && !settings) {
          askPane(ask);
          sidebar.close();
          return true;
        }
        return Promise.resolve(go(board, boardHref)).then((shown) => { if (shown) askPane(ask); return shown; });
      }
      if (view.kind === 'settings') {
        if (current?.view.kind === 'board' && current.route === view.route) {
          const here = viewAt(location.href);
          if (here?.kind === 'board') current.view = here;
          AppRouter.replace(href);
          showSettings();
          sidebar.close();
          return true;
        }
        const board = { kind: 'board', route: view.route, hash: '' };
        return Promise.resolve(go(board, AppRouter.urlOf(board))).then((shown) => {
          if (!shown) return false;
          AppRouter.replace(href);
          showSettings();
          return true;
        });
      }
      if (view.kind === 'hub' && current?.view.kind === 'hub' && !reload) {
        return Promise.resolve(current.v.B.openSettings(view)).then((shown) => {
          if (shown) { current.view = view; sidebar.close(); }
          return shown;
        });
      }
      const stays = !reload && current && sameView(current.view, view);
      const finish = () => {
        AppRouter.replace(href);
        if (!stays) show(view);
        else {
          current.view = view;
          dispatchEvent(new HashChangeEvent('hashchange'));
        }
        sidebar.close();
        return true;
      };
      // Staying, the switch tears down only the board's Settings.
      const loses = stays ? Boolean(settings) && dirty() : dirty();
      if (!loses) { if (stays && settings) removeSettings(); return finish(); }
      return BoardDialogs.confirm('Leave without saving? Your unsaved edits here will be lost.').then((leave) => (leave ? (removeSettings(), finish()) : false));
    }

    // `/` opens this device's last board, else the board the hub picks (sidebar data's start), else the hub's page
    // (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md).
    let first = viewAt(location.href);
    if (first?.kind === 'start') {
      let last = null;
      try { last = localStorage.getItem(LAST_KEY); } catch {}
      const pick = boards().has(last) ? last : data?.start || null;
      history.replaceState(history.state, '', boards().has(pick) ? `/${encodeURIComponent(pick)}/` : '/_hub/');
      first = viewAt(location.href);
    }
    if (!AppRouter.mounted(first)) { location.replace('/_hub/'); return; }

    let pane = null;
    if (inPane(first)) {
      pane = paneAsk(first, location.href);
      first = { kind: 'board', route: first.route, hash: '' };
      history.replaceState(history.state, '', AppRouter.urlOf(first));
    }
    if (needsLate(first)) await loadLate();
    AppRouter.listen({ boards, go });
    opener = (url, { frames = true } = {}) => {
      const view = viewAt(url);
      if (!AppRouter.mounted(view) || (!frames && view.kind === 'frame')) return false;
      go(view, new URL(url, location.href).href);
      return true;
    };
    // Answered at once, since the switch may wait on the owner's answer about an unsaved edit.
    navigator.serviceWorker?.addEventListener('message', (e) => {
      const url = e.data?.open;
      if (typeof url !== 'string') return;
      e.ports?.[0]?.postMessage({ routed: open(url) });
    });
    navigator.serviceWorker?.startMessages?.();

    Jank.start({ page: () => (settings ? 'settings' : current.view.kind) });
    show(first);
    if (pane) askPane(pane);
    takeStream();
    background();
    addEventListener('visibilitychange', () => { if (!document.hidden) openStream(); });
    addEventListener('pageshow', openStream);
    // A page kept in the back-forward cache keeps its stream's connection, and a few such pages take every connection
    // the browser allows the hub, so the next page's requests wait.
    addEventListener('pagehide', (e) => {
      if (!e.persisted || !es) return;
      clearTimeout(retry);
      es.close();
    });
  }

  return { start, open, codeSeen, reload };
})();
