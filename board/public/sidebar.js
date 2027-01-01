// The sidebar's behaviour on a page with <aside id="sidebar" class="sidebar"> and <div id="sidebarScrim"
// class="sidebar-scrim">, after ui-progress-bar.js, ui-page-header.js and ui-sidebar.js (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md).
// Sidebar.mount({here, data}) paints `data` or the last copy this device stored; the app shell hands it each new copy
// through setData from its one stream (shell.js). The page header's logo (a.hub) toggles the sidebar at every
// width, with what waits on the other sites in its accessible label. Below 900px the sidebar is a drawer: the logo or a swipe in from the
// left edge opens it, and the scrim, Escape, ✕, the drawer's own logo or a swipe back closes it. From 900px it is a
// rail, which its own logo or a drag past its minimum (col-resize.js) collapses and the page's logo brings back. A
// sidebar starting to show over the page closes the open popup (popup.js cover). This device remembers a collapsed
// rail, and <html> carries sb-collapsed meanwhile
// (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md).
// The list is at its end the first time the sidebar shows after the app opens, then keeps its place through a repaint, a
// closed drawer and a reload of the page (docs/adr/2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md).
// Switch mode: s pressed twice within a second, outside a text field or a contenteditable, over an open sheet too, focuses the board's lanes and shows each
// row's key (ui-sidebar.js switchKeys), opening the drawer or showing a collapsed rail until it ends; the next key opens
// that row through open(href). Escape, a click, a held modifier, typing in a field or 3 seconds with no key end it
// with nothing opened. A key it uses is defaultPrevented, so the board's other shortcuts skip it.
// The shortcuts sheet: h pressed twice within a second, on a device with a fine pointer that hovers, under the same
// rules as s, shows or hides ui-sidebar.js shortcuts in a centred sheet over the dimmed page; Escape closes it.
// mount({here, data, open, reload}): open(href) shows a row's page, by default by loading it; reload() reloads the app.
// → {setHere(route), setData(data), setUpdate(state), checkDevice(), close(), toggle(), keydown(e), pointerdown()}, toggle doing what the
// logo does, checkDevice reading this device's push subscription again, and keydown and pointerdown taking a framed
// page's events (view-frame.js), as the document's own
// A starting board's row (docs/adr/2026-11-04-1914-a-new-board-shows-its-start-steps-and-clone-progress.md): when the board
// joins, its row fades in, and a repaint during the fade carries it on from where it was.
(function () {
  const DATA_KEY = 'hub:sidebar';
  // app.html reads it before the first paint, so a collapsed rail never shows for a moment.
  const COLLAPSED_KEY = 'hub:sidebarCollapsed';
  // app.html reads this tab's copy too, so the list is in its place at the first paint.
  const PLACE_KEY = 'hub:sidebarPlace';
  const RAIL = '(min-width: 900px)';
  // A phone has no keys to press, so it never shows the shortcuts sheet.
  const DESKTOP = '(hover: hover) and (pointer: fine)';
  const TWICE_MS = 1000;
  // sidebar.css sb-join's length.
  const JOIN_MS = 2500;
  // paint() sets the bar's duration from this and its delay from switching.started.
  const IDLE_MS = 3000;
  const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  const MODIFIERS = new Set(['Shift', 'Meta', 'Control', 'Alt', 'AltGraph', 'CapsLock', 'Fn']);
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode or full: no copy */ } };

  // This device's notifications, as ui-sidebar.js sidebar takes them. The hub hears this browser's subscription on each page's
  // load (hub-kit.js postSubscription) and says whether they are on here; out of reach, the subscription stands for its answer.
  async function deviceState() {
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone ? 'install' : null;
    if (Notification.permission === 'denied') return 'blocked';
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return 'off';
      return await globalThis.HubKit.postSubscription(sub).catch(() => true) ? 'on' : 'off';
    } catch { return null; }
  }

  function mount({ here = '', data = null, open: openRow = (href) => location.assign(href), reload = () => {} } = {}) {
    const aside = document.getElementById('sidebar');
    const scrim = document.getElementById('sidebarScrim');
    // ui.js replaces the BoardUI global when it loads after this, so the renderers are held here.
    const { sidebar, sidebarBody, logoState, failedStart, loadSheet, loadStatus, recount, updateRow, othersWaiting, switchKeys, shortcuts, changes } = globalThis.BoardUI || {};
    const resumeOf = (route) => `resume ${route}`;
    const none = { setHere() {}, setData() {}, setUpdate() {}, checkDevice() {}, close() {}, toggle() {}, keydown() {}, pointerdown() {} };
    if (!aside || !sidebar) return none;
    if (!data) { try { data = JSON.parse(read(DATA_KEY) || 'null'); } catch { data = null; } }
    let device = null;
    let update = null;
    // The hub's version when this page booted; the row names the version only once it differs.
    let bootVersion = data?.version ?? null;
    let updateHTML = '';
    const rail = matchMedia(RAIL);
    const html = document.documentElement;
    let collapsed = read(COLLAPSED_KEY) === '1';
    html.classList.toggle('sb-collapsed', collapsed);

    // The sidebar's head is a page header too, so the page's own logo is the one outside it.
    const pageLogo = (el) => (el && !el.closest('.sidebar') ? el : null);
    // Both logos' states (ui-sidebar.js logoState), the page header's of the board it is on and the sidebar's of the whole
    // host, as attributes on <html> that sidebar.css colours their arrows by, so neither header is redrawn, and in each
    // logo's label and hover words. A board page toggles link-offline on <html> and calls BoardUI.repaintLogos.
    function paintLogos() {
      const offline = html.classList.contains('link-offline');
      const logos = [...document.querySelectorAll('.top a.hub')];
      const show = (scope, shown, logo, name, more = []) => {
        if (shown) html.setAttribute(`data-${scope}-state`, shown.state);
        else html.removeAttribute(`data-${scope}-state`);
        const words = [shown?.words, ...more].filter(Boolean);
        logo?.setAttribute('aria-label', [name, ...words].join(', '));
        return words.join(', ');
      };
      html.classList.toggle('sb-update', Boolean(update));
      const n = othersWaiting(data, here);
      const page = logos.find(pageLogo);
      const ready = update && 'new version ready';
      const words = show('page', logoState(data, { here, offline }), page, 'Boards', [ready, n && `${n} action needed on other boards`]);
      page?.setAttribute('title', words && words[0].toUpperCase() + words.slice(1));
      const own = logos.find((el) => !pageLogo(el));
      const host = show('host', logoState(data, { offline }), own, 'Hide boards');
      own?.setAttribute('title', ['Hide boards', host].filter(Boolean).join(', '));
    }
    globalThis.BoardUI.repaintLogos = paintLogos;
    // switching: {opened, started, timer} while switch mode shows, opened when it opened the drawer, started on performance.now().
    let switching = null;
    // joined: when each board that was starting joined, by route, through its fade.
    const joined = new Map();
    const startsRunning = () => (data?.starting || []).filter((s) => !s.failed);
    function paintJoined() {
      const now = Date.now();
      for (const [route, at] of joined) {
        const row = now - at < JOIN_MS && aside.querySelector(`a.sb-row[href="/${encodeURIComponent(route)}/"]`);
        if (!row) { joined.delete(route); continue; }
        row.classList.add('sb-joined');
        row.style.animationDelay = `-${now - at}ms`;
      }
    }
    // The list's bottom edge fades while more of it follows (sidebar.css sb-more).
    function markMore() {
      const list = aside.querySelector('.sb-scroll');
      list?.classList.toggle('sb-more', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
    }
    // The list's place: how far it is scrolled, less the height of the top above it, so its cards stay where they are on
    // screen as the top grows or shrinks. null, until the sidebar has shown a list that scrolls, is the list's end. This
    // tab keeps it over a reload.
    let place = null;
    try { place = JSON.parse(sessionStorage.getItem(PLACE_KEY)); } catch { /* no storage: the list starts at its end */ }
    // The scrollTop last set or read here: any other is the owner's scroll.
    let scrolled = null;
    const showing = () => (rail.matches ? !collapsed || Boolean(switching) : isOpen());
    const topHeight = () => /** @type {HTMLElement} */ (aside.querySelector('.sb-top')).offsetHeight;
    // A window so short that the top would take over half of it scrolls the whole sidebar as one (sidebar.css sb-short).
    const tooShort = () => topHeight() > innerHeight / 2;
    const isShort = () => aside.querySelector('.sb-body').classList.contains('sb-short');
    const scroller = () => aside.querySelector(isShort() ? '.sb-body' : '.sb-scroll');
    function readPlace() {
      if (scrolled === null || scroller().scrollTop === scrolled) return;
      scrolled = scroller().scrollTop;
      place = scrolled - topHeight();
    }
    function putBack() {
      if (!data) return;
      aside.querySelector('.sb-body').classList.toggle('sb-short', tooShort());
      const box = scroller();
      box.scrollTop = place === null ? box.scrollHeight : place + topHeight();
      scrolled = box.scrollTop;
      if (showing() && box.scrollHeight > box.clientHeight) place ??= scrolled - topHeight();
      markMore();
    }
    function keepPlace() {
      try { if (place !== null) sessionStorage.setItem(PLACE_KEY, JSON.stringify(place)); } catch { /* no storage: a reload starts at the list's end */ }
    }
    // A repaint keeps the list's place, so a new copy doesn't move it under a finger, and the sidebar's head, so the
    // logo's arrows fade from state to state.
    function paint() {
      if (!data) { paintLogos(); return; }
      readPlace();
      // Screen readers announce a role="status" node only when its own content changes, so the node outlives the repaint.
      const held = aside.querySelector('.sb-update');
      const body = aside.querySelector('.sb-body');
      const options = { here, device, switching: Boolean(switching) };
      // A course the owner resumed, while the hub has yet to say it starts.
      const shown = { ...data, sites: data?.sites?.map((s) => (s.listen === 'asleep' ? { ...s, resuming: changes.of(resumeOf(s.route)) } : s)) };
      if (body) body.innerHTML = sidebarBody(shown, options);
      else aside.innerHTML = sidebar(shown, options);
      if (switching) {
        const bar = aside.querySelector('.ks-bar');
        bar.style.animationDelay = `${switching.started - performance.now()}ms`;
        bar.style.animationDuration = `${IDLE_MS}ms`;
      }
      const fresh = aside.querySelector('.sb-update');
      if (held) fresh.replaceWith(held);
      const row = updateRow(update, data.version && data.version !== bootVersion ? data.version : null);
      if (!held || row !== updateHTML) (held || fresh).innerHTML = row;
      updateHTML = row;
      putBack();
      paintJoined();
      paintLogos();
    }
    // One the hub stamped lower than the one drawn is older, such as a slow fetch's that lands after a pushed one
    // ([The hub page shows the newest answer by the hub's stamp](../../docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)).
    function setData(next) {
      if (!next || next.stamp < data?.stamp) return;
      const starting = new Set(startsRunning().map((s) => s.route));
      for (const s of next.sites || []) if (starting.has(s.route)) joined.set(s.route, Date.now());
      bootVersion ??= next.version ?? null;
      data = next;
      write(DATA_KEY, JSON.stringify(data));
      paint();
      const loadLines = document.getElementById('loadSheet')?.querySelector('.ls-status');
      if (loadLines) loadLines.innerHTML = loadStatus(data);
    }
    function setUpdate(state) {
      update = state;
      paint();
    }

    const isOpen = () => aside.classList.contains('open');
    // The open drawer is placed in the page, not fixed (sidebar.css), so it follows a scroll the page's lock doesn't stop:
    // a turned phone, a view opened under it.
    const stand = () => aside.style.setProperty('--page-y', `${globalThis.scrollY}px`);
    globalThis.addEventListener?.('scroll', () => { if (isOpen()) stand(); }, { passive: true });
    function open() {
      if (rail.matches || isOpen()) return;
      globalThis.Popup.cover();
      stand();
      aside.classList.add('open');
      putBack();
      scrim?.classList.add('on');
    }
    function close() {
      if (!isOpen()) return;
      aside.classList.remove('open');
      scrim?.classList.remove('on');
    }
    // sb-anim slides the rail only on a tap, so a page that opens collapsed, or a drag that already shrank it to a sliver,
    // doesn't slide it.
    let settle = null;
    function collapse(on, { slide = true } = {}) {
      collapsed = on;
      if (!on) putBack();
      write(COLLAPSED_KEY, on ? '1' : '0');
      html.classList.toggle('sb-anim', slide);
      html.classList.toggle('sb-collapsed', on);
      window.ColResize?.fit();
      clearTimeout(settle);
      settle = setTimeout(() => html.classList.remove('sb-anim'), 400);
    }
    function toggle() {
      if (rail.matches) collapse(!collapsed);
      else if (isOpen()) close();
      else open();
    }
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    async function refresh() {
      const response = await fetch('/_hub/sidebar.json');
      if (!response.ok) throw new Error('Could not refresh boards.');
      setData(await response.json());
    }
    // A New board or course's start, sent once: its sheet keeps what was typed, and Start is there to tap again.
    async function start(url, input) {
      const response = await globalThis.BoardUI.hubChange(url, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      const out = await response.json();
      if (!response.ok) throw new Error(out.error);
      return out;
    }
    function newBoard() {
      close();
      BoardDialogs.repoSheet({
        async save(input, selected) {
          const { route } = await start('/_hub/new-board', input);
          setData({ ...data, starting: [...(data?.starting || []).filter((s) => s.route !== route), { route, title: input.name, repo: selected.clone, step: 'cloning', stepAt: new Date().toISOString(), askedAt: new Date().toISOString(), failed: false }] });
          if (rail.matches) collapse(false); else open();
          aside.querySelector(`[data-starting="${route}"]`)?.scrollIntoView({ block: 'nearest' });
          refresh().catch(() => {});
        },
        // A course's Starting row ends Pages (ui-sidebar.js), shown at once and then from the hub's answer; a source repo
        // not cloned yet starts it on cloning.
        async course(input, repo) {
          const { route } = await start('/_hub/new-course', input);
          const now = new Date().toISOString();
          setData({ ...data, starting: [...(data?.starting || []).filter((s) => s.route !== route), { route, title: input.name, course: true, step: repo && !repo.cloned ? 'cloning' : 'starting', stepAt: now, askedAt: now, failed: false }] });
          if (rail.matches) collapse(false); else open();
          aside.querySelector(`[data-starting="${route}"]`)?.scrollIntoView({ block: 'nearest' });
          refresh().catch(() => {});
        },
        onClose: () => aside.querySelector('[data-new-board]')?.focus({ preventScroll: true }),
      });
    }
    // Tapping a course whose session is down asks first; Resume starts it for the next lesson and the row reads starting
    // (hub/new-course.mjs resumeCourse), Cancel leaves the row as it is. Out of reach it is retried by itself (changes.js),
    // the row reading retrying with an ✕ that takes it back. The course opens only when the first try got through, as the
    // owner may be elsewhere by a later one.
    async function resumeCourse(link) {
      const route = link.dataset.resumeCourse;
      const href = link.getAttribute('href');
      if (!(await BoardDialogs.confirm(`${link.dataset.title}: its session is down. Resume it for the next lesson?`))) return;
      const { ok, why, retried, replaced, takenBack } = await changes.send({ url: '/_hub/resume-course', name: resumeOf(route), tap: true, quiet: true, body: { route } });
      if (replaced || takenBack) return;
      if (ok) {
        setData({ ...data, sites: data.sites.map((s) => (s.route === route ? { ...s, listen: 'starting', sub: { stale: false, status: { shape: 'dot', colour: 'orange', word: 'starting' } } } : s)) });
        if (!retried) aside.querySelector(`a.sb-row[href="${CSS.escape(href)}"]`)?.click();
      } else await BoardDialogs.notice(why);
      refresh().catch(() => {});
    }
    aside.addEventListener('click', async (e) => {
      const back = e.target.closest?.('[data-resume-back]');
      if (back) { e.preventDefault(); changes.takeBack(resumeOf(back.dataset.resumeBack)); return; }
      const down = e.target.closest?.('[data-resume-course]');
      if (down) { e.preventDefault(); resumeCourse(down); return; }
      const refreshApp = e.target.closest?.('[data-app-reload]');
      if (refreshApp) {
        if (!refreshApp.disabled && update !== 'reloading') { setUpdate('reloading'); reload(); }
        return;
      }
      if (e.target.closest?.('[data-new-board]')) { newBoard(); return; }
      const failed = e.target.closest?.('[data-failed-start]');
      if (failed) openFailed(failed.dataset.failedStart);
    });
    // Host load (ui-sidebar.js loadSheet; docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md,
    // docs/adr/2026-12-02-0436-one-press-and-hold-module.md): it opens on the reading this device keeps (load-copy.js), and
    // reads /_hub/machine.json as it opens, every group shut, and again after a Stop, keeping the groups open that were.
    // Every TOP_MS, the page timer's beat, it reads again, redraws its top alone (ui-sidebar.js loadTop) and counts the
    // rows' ages on, so a hold or a refusal in the rows stays put. While the host is out of reach it shows the kept
    // reading as of its time, with nothing counting on, and a line in the list's place until an answer brings the list
    // back. A fold opens or shuts its group; the window's label redraws the top at the window it names. Stop is held
    // (dialogs.js hold): held, it waits (ui.js waitOn) on /_hub/machine/stop, whose refusal shows in the row, and the
    // re-read drops the stopped row; let go sooner, it toasts "Hold to stop". The lines under the title come from the
    // sidebar's data, which setData redraws.
    function openLoad() {
      if (document.getElementById('loadSheet')) return;
      const TOP_MS = 15000;
      // As long as a board's load gets (app.js), since a sleeping host leaves a request hanging.
      const READ_MS = 20000;
      // A page in reach hears a reading a minute, so an older one says its time until the hub answers.
      const FRESH_MS = 2 * 60_000;
      const { loadCopy, loadTop, loadList } = globalThis.BoardUI;
      // How the last read ended: null before the first has, then ok, offline, or error with why.
      let ended = null;
      let why = null;
      let groups;
      let hours = 1;
      let reading = false;
      const openGroups = new Set();
      const isOffline = () => (ended ? ended === 'offline' : html.classList.contains('link-offline'));
      const isPast = () => Boolean(loadCopy.now()) && ended !== 'ok' && (ended !== null || isOffline() || Date.now() - Date.parse(loadCopy.now().at) > FRESH_MS);
      const shown = () => loadCopy.now() && { ...loadCopy.now(), groups };
      const el = BoardUI.makeSheet({
        id: 'loadSheet', labelledBy: 'loadSheetTitle', html: loadSheet(shown(), { sidebarData: data, past: isPast(), offline: isOffline() }), centred: true,
        closed: () => { offHold(); toasts?.destroy(); clearInterval(topTicker); },
      });
      // The toasts sit in the sheet: a page's own would show under the modal.
      let toasts = null;
      const toast = (text) => { (toasts ||= BoardToasts.create(el)).toast(text); };
      const drawTop = () => {
        // Focus stays on the window label it was on, CPU's or memory's.
        const focused = [...el.querySelectorAll('.ls-window')].indexOf(document.activeElement);
        const past = isPast();
        el.querySelector('.ls-top').outerHTML = loadTop(shown(), { hours, past });
        el.querySelector('.ls-status').innerHTML = loadStatus(data, past ? Date.parse(loadCopy.now().at) : undefined, past);
        if (focused >= 0) el.querySelectorAll('.ls-window')[focused]?.focus();
      };
      const drawList = () => {
        el.querySelector('.ls-list').innerHTML = loadList(shown(), { open: openGroups, offline: isOffline(), error: why });
        BoardUI.focusIn(el);
      };
      // A tick's read skips while another read is out; a full read never does.
      async function read({ top = false } = {}) {
        if (top && reading) return;
        reading = true;
        const request = new AbortController();
        const limit = setTimeout(() => request.abort(), READ_MS);
        const listed = Array.isArray(groups);
        why = null;
        try {
          const response = await fetch('/_hub/machine.json', { headers: { accept: 'application/json' }, signal: request.signal });
          if (response.ok) {
            const answer = await response.json();
            loadCopy.take(answer);
            ended = 'ok';
            groups = answer.groups;
          // Tailscale answers a 5xx of its own while the hub is down.
          } else if (response.status >= 502) ended = 'offline';
          else { ended = 'error'; why = `The hub answered ${response.status}.`; }
        } catch { ended = 'offline'; }
        clearTimeout(limit);
        reading = false;
        if (ended === 'offline') groups = undefined;
        drawTop();
        // Rows on screen stay through a tick, and through an answer that holds none.
        if (!listed || ended === 'offline' || (ended === 'ok' && !top)) drawList();
      }
      async function stop(button) {
        const refused = button.closest('.ls-item').querySelector('.ls-refused');
        refused.hidden = true;
        try {
          const request = fetch('/_hub/machine/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pid: Number(button.dataset.stop) }) });
          const response = await BoardUI.waitOn(button, request);
          // Not sent again: by then the number may be another program's.
          if (response.headers.get('x-kickflip-restarting')) throw new Error('The hub was restarting. Nothing was stopped.');
          if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || `The hub answered ${response.status}.`);
          await read();
        } catch (err) {
          refused.textContent = err.message;
          refused.hidden = false;
        }
      }
      const offHold = BoardDialogs.hold(el, {
        selector: '[data-stop]', words: 'Hold to stop', toast, fire: stop,
        ask: async (button) => BoardDialogs.confirm(`Stop ${button.closest('.ls-item').querySelector('.ls-cmd').textContent} (pid ${button.dataset.stop})? It ends the process and anything it's doing.`),
      });
      el.addEventListener('click', (e) => {
        if (BoardUI.onBackdrop(e, el) || e.target.closest('[data-load-close]')) { BoardUI.closeSheet(el); return; }
        const fold = e.target.closest('[data-fold]');
        if (fold) {
          const inner = fold.nextElementSibling;
          inner.hidden = !inner.hidden;
          fold.setAttribute('aria-expanded', String(!inner.hidden));
          if (inner.hidden) openGroups.delete(fold.dataset.fold); else openGroups.add(fold.dataset.fold);
          return;
        }
        const next = e.target.closest('[data-window]');
        if (next) {
          hours = Number(next.dataset.window);
          drawTop();
        }
      });
      const topTicker = setInterval(() => { if (!isPast()) recount(el); read({ top: true }); }, TOP_MS); // poll: load-sheet-top
      // A sheet opened before the page took up its copy.
      if (!loadCopy.now()) loadCopy.read().then(() => { if (!ended && loadCopy.now()) { drawTop(); drawList(); } });
      read();
    }
    // A failed start's sheet (docs/adr/2026-11-02-2006-a-failed-start-retries-from-its-sheet.md). Dismiss deletes its Starting
    // record; Retry starts it again, and its row reads starting… until the hub's next copy says otherwise. Each is sent until
    // the hub takes or refuses it (changes.js), its button red meanwhile from the first failed try, with the sheet closed
    // or open; a Dismiss tapped after a Retry takes its place.
    function openFailed(route) {
      const s = (data?.starting || []).find((x) => x.route === route && x.failed);
      if (!s || document.getElementById('failedStartSheet')) return;
      const el = BoardUI.makeSheet({ id: 'failedStartSheet', labelledBy: 'failedStartTitle', html: failedStart(s, { home: data.home }), centred: true });
      el.setAttribute('data-failed-of', route);
      changes.draw();
      const done = () => BoardUI.closeSheet(el);
      // The tapped button waits (ui.js waitOn), the other disabled, until the hub answers.
      async function act(button, at, request, after) {
        const refused = el.querySelector('.fs-refused');
        refused.hidden = true;
        const sent = changes.send({ ...request, url: `/_hub/new-board/${encodeURIComponent(route)}${request.path || ''}`, name: `failed start ${route}`, at: `[data-failed-of="${route}"] ${at}`, tap: true, quiet: true });
        const { ok, why, replaced } = await BoardUI.waitOn(button, sent, { group: el.querySelectorAll('.fs-actions button') });
        if (replaced) return;
        if (ok) {
          after();
          if (el.isConnected) done();
          refresh().catch(() => {});
        } else if (el.isConnected) {
          refused.textContent = why;
          refused.hidden = false;
        } else changes.toast(`${s.title}: ${why}`);
      }
      el.addEventListener('click', (e) => {
        if (BoardUI.onBackdrop(e, el) || e.target.closest('[data-failed-close]')) { done(); return; }
        const dismiss = e.target.closest('[data-failed-dismiss]');
        const retry = e.target.closest('[data-failed-retry]');
        if (dismiss) {
          act(dismiss, '[data-failed-dismiss]', { method: 'DELETE' }, () => setData({ ...data, starting: data.starting.filter((x) => x.route !== route) }));
        } else if (retry) {
          act(retry, '[data-failed-retry]', { path: '/retry', body: {} }, () => {
            const { error, percent, ...rest } = s;
            const again = { ...rest, step: 'cloning', stepAt: new Date().toISOString(), askedAt: new Date().toISOString(), failed: false };
            setData({ ...data, starting: data.starting.map((x) => (x.route === route ? again : x)) });
          });
        }
      });
      el.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
      (el.querySelector('[data-failed-retry]') || el.querySelector('[data-failed-dismiss]')).focus({ preventScroll: true });
    }
    document.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      // The Hub card's word, and the Hub page's Machine row (ui-hub.js machineRow).
      if (e.target.closest?.('[data-load-sheet]')) { openLoad(); return; }
      if (e.target.closest?.('[data-sidebar-close]')) { e.preventDefault(); if (rail.matches) collapse(true); else close(); return; }
      if (!pageLogo(e.target.closest?.('.top a.hub'))) return;
      e.preventDefault();
      toggle();
    });
    document.addEventListener('sidebar-collapse', () => collapse(true, { slide: false }));
    scrim?.addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && isOpen()) close(); });

    let lastS = -Infinity;
    function startSwitch() {
      lastS = -Infinity;
      switching = { opened: !rail.matches && !isOpen(), started: performance.now(), timer: setTimeout(() => endSwitch(), IDLE_MS) };
      if (switching.opened) open();
      // A collapsed rail shows over the page for as long as switch mode runs.
      if (rail.matches && collapsed) globalThis.Popup.cover();
      aside.classList.add('ks-on');
      paint();
    }
    function endSwitch({ keepDrawer = false } = {}) {
      if (!switching) return;
      clearTimeout(switching.timer);
      const { opened } = switching;
      switching = null;
      // No repaint here: a click that ended it must land on the row it pressed, so the keys only hide (sidebar.css).
      aside.classList.remove('ks-on');
      if (opened && !keepDrawer) close();
    }
    // A framed page's event comes from another window, so its target is checked by duck type, not instanceof.
    const inField = (t) => Boolean(t?.closest?.(FIELD));

    // help: the shortcuts sheet until it has closed; closing gives the focus back to what had it.
    let help = null;
    let lastH = -Infinity;
    function closeHelp() {
      if (help) BoardUI.closeSheet(help);
    }
    function toggleHelp() {
      if (help) { closeHelp(); return; }
      const el = BoardUI.makeSheet({ id: 'shortcutsSheet', className: 'shortcuts-sheet', labelledBy: 'shortcutsTitle', html: shortcuts(), centred: true, closed: () => { help = null; } });
      el.addEventListener('click', (e) => { if (BoardUI.onBackdrop(e, el) || e.target.closest('[data-shortcuts-close]')) closeHelp(); });
      help = el;
    }

    function keydown(e) {
      if (MODIFIERS.has(e.key) || e.isComposing || e.defaultPrevented) return;
      const mods = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
      if (switching) {
        if (e.key === 'Escape') { e.preventDefault(); endSwitch(); return; }
        if (mods || inField(e.target)) { endSwitch(); return; }
        e.preventDefault();
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const row = switchKeys(data).find((k) => k.num === key || k.letter === key);
        endSwitch({ keepDrawer: Boolean(row) });
        if (row) {
          aside.querySelector(`a.sb-row[href="${row.href}"]`).scrollIntoView({ block: 'nearest' });
          openRow(row.href);
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (key !== 's') lastS = -Infinity;
      if (key !== 'h') lastH = -Infinity;
      if ((key !== 's' && key !== 'h') || e.repeat) return;
      if (mods || inField(e.target)) { lastS = lastH = -Infinity; return; }
      const now = Date.now();
      if (key === 'h') {
        if (!matchMedia(DESKTOP).matches || help) { lastH = -Infinity; return; }
        if (now - lastH <= TWICE_MS) { lastH = -Infinity; e.preventDefault(); BoardUI.focusLeftPane(); toggleHelp(); return; }
        lastH = now;
        return;
      }
      if (!data) { lastS = -Infinity; return; }
      if (now - lastS <= TWICE_MS) { e.preventDefault(); BoardUI.focusLeftPane(); startSwitch(); return; }
      lastS = now;
    }
    function pointerdown() { endSwitch({ keepDrawer: true }); }
    // Capturing, so switch mode sees a key before any view's own shortcut does.
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('pointerdown', pointerdown, true);
    rail.addEventListener?.('change', () => { endSwitch(); close(); putBack(); });
    // A swipe opens from the left edge and closes back toward it; a mostly vertical drag is a scroll.
    let swipe = null;
    addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      swipe = !rail.matches && (isOpen() || t.clientX < 24) ? { x: t.clientX, y: t.clientY, opening: !isOpen() } : null;
    }, { passive: true });
    addEventListener('touchmove', (e) => {
      if (!swipe) return;
      const t = e.touches[0];
      const dx = t.clientX - swipe.x;
      if (Math.abs(t.clientY - swipe.y) > Math.abs(dx)) { swipe = null; return; }
      if (swipe.opening && dx > 40) { open(); swipe = null; } else if (!swipe.opening && dx < -50) { close(); swipe = null; }
    }, { passive: true });

    const checkDevice = () => deviceState().then((d) => { device = d; paint(); });
    // Scroll doesn't bubble, so it is heard on the way down; a turned phone or a dragged rail resizes the list.
    aside.addEventListener('scroll', () => { readPlace(); markMore(); }, true);
    if (globalThis.ResizeObserver) new ResizeObserver(() => { if (data && (place === null || isShort() !== tooShort())) putBack(); else markMore(); }).observe(aside);
    // A phone drops a hidden page with no pagehide.
    addEventListener('pagehide', keepPlace);
    document.addEventListener('visibilitychange', () => { if (document.hidden) keepPlace(); });
    paint();
    changes.watch(paint);
    checkDevice();
    // Coming back to a page from the back-forward cache shows the drawer as it was left.
    addEventListener('pageshow', (e) => { if (e.persisted) close(); });

    function setHere(route) {
      here = route;
      paint();
    }
    return { setHere, setData, setUpdate, checkDevice, close, toggle, keydown, pointerdown };
  }

  globalThis.Sidebar = { mount };
})();
