// The board view's header and GitHub status: the time since the last change signal or refresh, refresh, the In Review
// header's GitHub line (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md);
// the GitHub mark's Hub links sheet and a new board's setup checklist (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md);
// and the board menu the board's name opens, with Filters, Orchestrator and its sheet, and Settings. Needs app-core.js.
BoardView.part((B) => {
  const { $, state, toast } = B;
  const { statusLine, quiet, githubLine, remoteLine, linksList, setupCard, githubRefresh, headerControls } = BoardUI;

  function renderHeader(d) {
    renderStatus();
    $('#setup').hidden = !d.setup;
    $('#setup').innerHTML = setupCard(d.setup);
    if ($('#linksSheet').open) $('#linksList').innerHTML = linksList(d.links);
  }
  // The status line, and the moon right of the title while the owner reads away (hub/presence.mjs ownerTracker).
  const renderStatus = () => {
    B.root.classList.toggle('quiet', quiet(state.fresh?.at));
    $('#status').innerHTML = statusLine(state.fresh?.at, { link: state.link, orchestrator: state.board?.orchestrator, limitResets: state.board?.limitResets, neverSignedIn: state.board?.neverSignedIn });
    renderFaults();
    renderPause(B.pause?.());
    renderJoin();
    const moon = $('.away-moon');
    const away = Boolean(B.away?.());
    moon.classList.toggle('on', away);
    moon.setAttribute('aria-hidden', String(!away));
  };
  // Draws one of the strips at the top of the board, hidden while it is empty.
  const renderStrip = (selector, html) => {
    const el = $(selector);
    el.hidden = !html;
    BoardUI.setHTML(el, html);
  };
  // A red line for each hub fault that stands (HubUI.faultLines), above everything else on the board. A sidebar this
  // device stored before the hub sent faults has none.
  const renderFaults = () => renderStrip('#faultLines', HubUI.faultLines(B.faults?.() || [], { here: B.route, exit: globalThis.BoardUI.canExit(session(), joinNow()) }));
  // The hub's pause banner (HubUI.pauseBanner) at the top of the board while the gate pauses or nears its line, its forms
  // posting to the hub.
  const renderPause = (pause) => { renderStrip('#pauseBanner', HubUI.pauseBanner(pause)); globalThis.BoardUI.changes.draw(); };
  B.on($('#pauseBanner'), 'submit', async (ev) => {
    const form = ev.target;
    const action = form.getAttribute('action') || '';
    if (!action.startsWith('/_hub/')) return;
    ev.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    if (ev.submitter?.name) body.append(ev.submitter.name, ev.submitter.value);
    const { out } = await globalThis.BoardUI.changes.send({ url: action, body, at: ev.submitter });
    if (out?.pause && B.alive()) renderPause(out.pause);
  });
  // The host answered a board load (a 304 included) or a tap: the header's time starts again and the live counts lift from quiet.
  function landed() {
    state.fresh = { at: new Date().toISOString() };
    renderStatus();
  }
  B.tick(() => { if (!document.hidden) renderStatus(); });
  // Every live status counts up in place (ui-progress-bar.js recount).
  B.tick(() => { if (!document.hidden) BoardUI.recount(document); }, 2);
  // [The ↻ runs the hub's GitHub check and wakes no one](../../docs/adr/2026-12-30-1618-the-github-refresh-runs-the-hubs-check.md)
  // The ↻'s own check: null, or {state: 'checking' | 'retrying' | 'failed', seen: when GitHub was last checked as it was
  // asked, out while a try is, words and until for a failed one, and the retry clock's sendId, ts, tries and retryAt}.
  // It is over once a check has landed since, and a failed one once a check lands after until.
  let ask = null;
  function askNow(checks) {
    if (ask && (ask.state === 'failed' ? checks?.at > ask.until : (checks?.at ?? null) !== ask.seen)) ask = null;
    return ask;
  }
  const githubHeader = (d) => {
    if (d.remote) return `<span class="lane-github">${remoteLine(d.remote, { links: d.links })}</span>`;
    const tap = askNow(d.checks);
    return `<span class="lane-github">${githubLine(d.checks, { links: d.links, tap })}${githubRefresh(tap)}</span>`;
  };
  // Why the hub's check didn't read this board from GitHub, or null. out is POST /_hub/poll's answer (hub/github.mjs).
  function unreadWords(out) {
    const why = out.unread?.[B.route];
    if (why) return why.limited ? `GitHub’s limit is reached, back at ${globalThis.BoardUI.clock(new Date(why.limited))}` : why.reason;
    return out.checked.includes(B.route) ? null : out.failed[0] ?? 'The check didn’t reach this board.';
  }
  // A try as long as the longest the hub's check takes (bin/kickflip-commands.mjs poll-now waits longer still).
  const GIVE_UP_MS = 5 * 60_000;
  // One try of the ask: the hub runs its GitHub check now, or joins the one running (POST /_hub/poll), which adds no
  // event: a change wakes the orchestrator only through a wait of its own, as from any check. A hub out of reach is asked again on the
  // retry clock; a refusal ends it with its reason.
  async function tryCheck() {
    const mine = ask;
    mine.out = true;
    const began = Date.now();
    const abort = new AbortController();
    B.later(GIVE_UP_MS, () => abort.abort());
    let out = null;
    let refusal = null;
    try {
      const r = await fetch('/_hub/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flush: false }), signal: abort.signal });
      const body = await r.json();
      if (r.ok) out = body;
      else refusal = globalThis.BoardUI.refusedWhy({ status: r.status, reason: body.error });
    } catch { /* no answer: tried again below */ }
    if (out) await B.loadBoard({ via: 'signal' });
    mine.out = false;
    // A later tap's ask stands in its place.
    if (!B.alive() || (ask && ask !== mine)) return;
    if (out) {
      const words = unreadWords(out);
      ask = words ? { state: 'failed', words, until: out.unread?.[B.route]?.at ?? state.board.checks?.at ?? '' } : null;
    } else if (!ask) return;
    else if (refusal) ask = { state: 'failed', words: refusal, until: state.board.checks?.at ?? '' };
    else {
      mine.state = 'retrying';
      mine.tries = (mine.tries || 0) + 1;
      mine.retryAt = Math.max(Date.now(), began + B.outbox.clock.gap(mine, mine.tries));
    }
    B.render();
  }
  B.outbox.clock.add({ retrying: () => (ask?.state === 'retrying' && !ask.out ? [ask] : []), go: tryCheck });

  // The Hub links sheet: the GitHub mark opens it, from inside the lane's summary, so the tap must not fold the lane.
  const linksSheet = $('#linksSheet');
  function closeLinks() {
    BoardUI.closeSheet(linksSheet, B.later);
  }
  B.on(B.root, 'click', (ev) => {
    if (!ev.target.closest('[data-hub-links]')) return;
    ev.preventDefault();
    if (state.board && !linksSheet.open) openLinks();
  });
  function openLinks() {
    $('#linksList').innerHTML = linksList(state.board.links);
    linksSheet.classList.remove('closing');
    BoardUI.openSheet(linksSheet);
  }
  B.keepSheet('links', linksSheet, () => true, openLinks);
  B.on($('#linksClose'), 'click', closeLinks);
  B.on(linksSheet, 'click', (ev) => { if (BoardUI.onBackdrop(ev, linksSheet)) closeLinks(); });
  B.atUnmount(BoardUI.swipeToDismiss(linksSheet));
  B.on(linksSheet, 'cancel', (ev) => { ev.preventDefault(); closeLinks(); });
  // A tap asks for a check, and while one retries, tries now.
  B.on(B.root, 'click', (ev) => {
    if (!ev.target.closest('[data-check-github]')) return;
    ev.preventDefault();
    if (!state.board || ask?.out) return;
    if (ask?.state !== 'retrying') ask = { state: 'checking', seen: state.board.checks?.at ?? null, sendId: 'github-check', ts: new Date().toISOString() };
    tryCheck();
    B.render();
  });

  // docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
  // [One Orchestrator row holds its state, joining it and Restart](../../docs/adr/2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)
  // [Exit stops the orchestrator, and the next wait starts a new one](../../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
  // [The orchestrator's waits are in its one sheet](../../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
  // The board menu, which the board's name opens, and its Orchestrator row's sheet (ui-header.js boardMenu and joinSheet,
  // ui-waits.js waitsBody). Each
  // repaints with the header's status while open, so a start, the session's watcher or the link going down shows at once.
  // The menu shows its rows, or the Filters row's second level in their place (ui-header.js boardShowMenu;
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md): level, which each opening resets.
  const menu = $('#boardMenu');
  const menuOpen = $('#boardMenuOpen');
  const joinSheet = $('#joinSheet');
  let level = 'rows';
  // This page's Exit: whether its request is out; the command of the session it stopped, which the board on screen can
  // still hold; and the last one that failed, {command: its session's, words: why}, until the next tap.
  let exiting = false;
  let exited = null;
  let exitFailed = null;
  const gone = () => Boolean(exited) && state.board?.join?.command === exited;
  const session = () => (gone() ? null : state.board?.join ?? null);
  const joinNow = () => BoardUI.joinState({ orchestrator: gone() ? 'asleep' : state.board?.orchestrator, link: state.link });
  const menuOptions = () => {
    return {
      wakingSince: state.board.wakingSince,
      waiting: BoardUI.waitsSplit(state.board, joinNow()).waiting.length,
      show: { words: BoardUI.filterWords(state.boardFilter), on: state.boardFilter.length > 0 },
      settings: headerControls(controls).settings,
    };
  };
  // The Filters level's choices: All, then the filter's boxes, each counting the board's cards out of the New strip, with
  // Action needed the board's own count (ui-cards.js filterCounts).
  const showChoices = () => {
    const cards = state.board.items.filter((it) => !it.isNew);
    const counts = BoardUI.filterCounts(state.board, cards);
    return [{ id: 'all', name: 'All', count: cards.length, tone: '', on: !state.boardFilter.length },
      ...BoardUI.FILTER_BOXES.map(({ id, name, tone }) => ({ id, name, count: counts[id], tone, on: B.showsOnly(id) }))];
  };
  // B.context() is the session's context reading (hub/home.mjs sidebarSites). The header is wired before the board's
  // first load, when there is nothing to draw yet.
  function renderJoin() {
    if (!state.board) return;
    if (!menu.hidden) BoardUI.setHTML(menu, level === 'show' ? BoardUI.boardShowMenu(showChoices()) : BoardUI.boardMenu(joinNow(), menuOptions()));
    if (!joinSheet.open) return;
    const failed = exitFailed && exitFailed.command === session()?.command ? exitFailed.words : '';
    const { wakingSince, limitResets, neverSignedIn, heldBy, items } = state.board;
    const { contextLine, setHTML, waitsSplit, waitsBody, joinSheet: sheetParts } = globalThis.BoardUI;
    const split = waitsSplit(state.board, joinNow());
    const parts = sheetParts(session(), joinNow(), { context: contextLine(B.context?.()), wakingSince, limitResets, neverSignedIn, waits: split.waiting.length > 0, busy: heldBy === 'busy', exiting, failed });
    setHTML($('#joinState'), parts.state);
    setHTML($('#joinWaits'), waitsBody(split, items, { state: joinNow(), links: B.links }));
    setHTML($('#joinFoot'), parts.foot);
  }
  // The page's own toast would show behind the open sheet, so the sheet has its own.
  let panelToasts = null;
  B.atUnmount(() => panelToasts?.destroy());
  const say = (text) => (joinSheet.open ? (panelToasts ||= globalThis.BoardToasts.create(joinSheet)).toast(text) : toast(text));
  // The menu is a popup (popup.js) anchored on the header's brand, the logo and the name, so it drops from the header's
  // edge, and opened by the name: a press outside it and the name, the logo included, or Escape, closes it, Escape
  // focusing the name again.
  function showMenu(open) {
    level = 'rows';
    menu.hidden = !open;
    menuOpen.setAttribute('aria-expanded', String(open));
    renderJoin();
    if (open) Popup.open(menu, menuOpen.closest('.brand'), { opener: menuOpen, onClose: menuClosed });
    else Popup.close(menu);
  }
  function menuClosed(escaped) {
    showMenu(false);
    if (escaped) menuOpen.focus();
  }
  B.on(menuOpen, 'click', () => { if (state.board) showMenu(menu.hidden); });
  // A name that wraps makes a phone's bottom bar taller than usual; --bar-h lifts what sits above the bar with it
  // (page.css --app-bottom). A bar hidden while typing keeps its last height, so the page does not move.
  const bar = $('.top');
  const rootStyle = document.documentElement.style;
  const barSize = new ResizeObserver(() => { if (bar.offsetHeight) rootStyle.setProperty('--bar-h', `${bar.offsetHeight}px`); });
  barSize.observe(bar);
  B.atUnmount(() => { barSize.disconnect(); rootStyle.removeProperty('--bar-h'); });
  // The sheet's Exit asks the hub (POST /_hub/exit-orchestrator), not the board, so it works while the board's own
  // server is stuck or down.
  // What goes under the card's line: the list of what an exit stops (hub/exit-stops.mjs), or the one sentence in
  // its place. A hub slow to answer still leaves the card to open.
  async function exitStops() {
    const unread = '<p class="confirm-note">Couldn’t check what’s running.</p>';
    const stop = new AbortController();
    const late = setTimeout(() => stop.abort(), 3000);
    try {
      const r = await fetch(`/_hub/exit-orchestrator/${B.route}`, { headers: { accept: 'application/json' }, signal: stop.signal });
      if (!r.ok) return unread;
      const { busy, task, helpers } = await r.json();
      const entries = [
        ...(busy ? [task ? `Orchestrator, on ${globalThis.BoardUI.taskLink(task.key, task.ref, task.lane)} ${globalThis.BoardUI.linkText(task.title, B.links(task.key))}` : 'Orchestrator'] : []),
        ...helpers.map((h) => `Helper: ${globalThis.BoardUI.linkText(h, B.links(task?.key))}`),
      ];
      if (!entries.length) return '<p class="confirm-note">Nothing else is running.</p>';
      return `<p class="confirm-list-head" id="confirmListHead">This will stop:</p><ul class="confirm-list" aria-labelledby="confirmListHead">${entries.map((e) => `<li>${e}</li>`).join('')}</ul>`;
    } catch (e) { return e.name === 'TypeError' ? `<p class="confirm-note">${globalThis.BoardUI.onceOnline('What this will stop')}</p>` : unread; } finally { clearTimeout(late); }
  }
  let askingExit = false;
  async function exitOrchestrator() {
    if (exiting || askingExit) return;
    exitFailed = null;
    renderJoin();
    askingExit = true;
    const after = await exitStops();
    const yes = B.alive() && await B.confirm('Builds keep running.', { title: 'Exit Orchestrator?', after, ok: 'Exit', danger: true });
    askingExit = false;
    if (!yes) return;
    const command = session()?.command;
    exiting = true;
    renderJoin();
    const unreached = `Could not exit ${state.board.title}. Is the host awake?`;
    let failed = '';
    try {
      const r = await globalThis.BoardUI.hubChange('/_hub/exit-orchestrator', {headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ route: B.route }) });
      if (!r.ok) failed = (await r.json()).error || unreached;
    } catch { failed = unreached; }
    exiting = false;
    if (!B.alive()) return;
    if (failed) exitFailed = { command, words: failed };
    else exited = command;
    renderStatus();
    // With the sheet open, its red line says why; the toast is for one closed meanwhile.
    if (failed && !joinSheet.open) toast(failed);
  }
  B.on(menu, 'click', (ev) => {
    const hit = (sel) => ev.target.closest(sel);
    if (hit('[aria-disabled="true"]')) { ev.preventDefault(); return; }
    // Filters and the back row swap the menu's contents, focus going to the row that swaps them back.
    if (hit('[data-show-open], [data-show-back]')) {
      level = hit('[data-show-open]') ? 'show' : 'rows';
      renderJoin();
      menu.querySelector(level === 'show' ? '[data-show-back]' : '[data-show-open]').focus();
      return;
    }
    const pick = hit('[data-show-pick]');
    if (pick) {
      showMenu(false);
      if (pick.dataset.showPick === 'all') B.clearFilter(); else B.showOnly([pick.dataset.showPick]);
      return;
    }
    if (!hit('[data-join-open], #settingsLink')) return;
    showMenu(false);
    if (hit('[data-join-open]')) openJoin();
  });
  function openJoin() {
    const { cutClose, openSheet, paneShows } = globalThis.BoardUI;
    cutClose(joinSheet);
    openSheet(joinSheet, { modal: !paneShows() });
    renderJoin();
  }
  B.keepSheet('join', joinSheet, () => true, openJoin);
  const closeJoin = () => BoardUI.closeSheet(joinSheet, B.later);
  // A task opened from the sheet shows beside it in the lanes while the pane shows, and under it otherwise, so there the
  // sheet closes.
  const uncoverTask = () => { if (!globalThis.BoardUI.paneShows()) closeJoin(); };
  B.on($('#joinClose'), 'click', closeJoin);
  B.on(joinSheet, 'click', (ev) => {
    if (BoardUI.onBackdrop(ev, joinSheet)) { closeJoin(); return; }
    const wait = ev.target.closest('[data-wait-open]');
    if (wait) { uncoverTask(); B.focusCard(wait.dataset.waitOpen); return; }
    if (ev.target.closest('a[href^="#selectedCard="]')) { uncoverTask(); return; }
    if (ev.target.closest('[data-exit]')) exitOrchestrator();
    if (ev.target.closest('[data-join-copy]')) {
      Promise.resolve().then(() => navigator.clipboard.writeText(state.board.join.command)).then(() => say('Copied'), () => say('Couldn’t copy'));
    }
  });
  // The exit card's task link opens that task on the board.
  B.on(window, 'hashchange', uncoverTask);
  B.atUnmount(BoardUI.swipeToDismiss(joinSheet));
  B.on(joinSheet, 'cancel', (ev) => { ev.preventDefault(); closeJoin(); });

  state.link = 'online';
  const controls = { wired: false, boardSettled: false, reloading: false };
  function applyControls() {
    const on = headerControls(controls);
    $('#refresh').disabled = !on.refresh;
    $('#refresh').classList.toggle('spinning', on.spin);
    renderJoin();
  }
  const headerWired = () => { controls.wired = true; applyControls(); };
  // Offline, the board stays as it was and reads as before; only the header time turns red
  // (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). Every button stays live: its tap
  // retries from the outbox, and goes out once the link is back
  // (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md).
  function setLink(link) {
    const was = state.link;
    state.link = link;
    if (link !== 'reconnecting') controls.boardSettled = true;
    B.root.classList.toggle('offline', link !== 'online');
    document.documentElement.classList.toggle('link-offline', link === 'offline');
    BoardUI.repaintLogos?.();
    applyControls();
    renderStatus();
    B.renderLate();
    if ((was === 'online') !== (link === 'online')) { B.linkChanged(); B.archiveLink(); B.renderBuild(); B.refreshLogs(); }
  }
  const linkUp = () => setLink('online');
  const linkDown = () => { if (state.link !== 'reconnecting') setLink('offline'); };
  // A load can return in milliseconds, so the spin and "reconnecting…" hold long enough to read.
  const RELOAD_MIN = 700;
  async function reloading(load) {
    controls.reloading = true;
    applyControls();
    try { await Promise.all([load(), new Promise((r) => setTimeout(r, RELOAD_MIN))]); }
    finally { controls.reloading = false; applyControls(); }
  }
  async function reconnect() {
    setLink('reconnecting');
    await reloading(() => B.loadBoard({ via: 'refresh' }));
    if (state.link === 'reconnecting') setLink('offline');
  }

  // The header refresh reloads the board and its open threads; only the GitHub ↻ has the hub check GitHub.
  // Offline, it retries the board load instead.
  B.on($('#refresh'), 'click', () => {
    if (state.link === 'offline') { reconnect(); return; }
    reloading(() => B.loadBoard({ via: 'refresh' }));
  });

  Object.assign(B, { renderHeader, renderStatus, landed, githubHeader, linkUp, linkDown, headerWired });
});
