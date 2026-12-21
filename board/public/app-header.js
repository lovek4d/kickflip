// The board view's header and GitHub status: the time since the last change signal or refresh, refresh, the In Review
// header's GitHub line (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md);
// the GitHub mark's Hub links sheet and a new board's setup checklist (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md);
// and the board menu the board's name opens, with Active waits, Join in terminal, Settings, Repo review and Pause. Needs app-core.js.
BoardView.part((B) => {
  const { $, state, toast } = B;
  const { statusLine, quiet, githubLine, remoteLine, linksList, setupCard, pendingCheck, githubRefresh, headerControls } = BoardUI;

  function renderHeader(d) {
    renderStatus();
    renderPrompts();
    $('#setup').hidden = !d.setup;
    $('#setup').innerHTML = setupCard(d.setup);
    if ($('#linksSheet').open) $('#linksList').innerHTML = linksList(d.links);
  }
  // The status line, and the moon right of the title while the owner reads away (hub/presence.mjs ownerTracker).
  const renderStatus = () => {
    B.root.classList.toggle('quiet', quiet(state.fresh?.at));
    $('#status').innerHTML = statusLine(state.fresh?.at, { link: state.link, watcher: state.board?.checks?.watcher, pause: B.pause?.() });
    renderPause(B.pause?.());
    renderJoin();
    const moon = $('.away-moon');
    const away = Boolean(B.away?.());
    moon.classList.toggle('on', away);
    moon.setAttribute('aria-hidden', String(!away));
  };
  // The hub's pause banner (HubUI.pauseBanner) at the top of the board while the gate pauses or nears its line, its forms
  // posting to the hub. Pause board's own pause has no hub form, so the header's title alone says it.
  const renderPause = (pause) => {
    const el = $('#pauseBanner');
    const html = pause?.manual === 'board' ? '' : HubUI.pauseBanner(pause);
    el.hidden = !html;
    BoardUI.setHTML(el, html);
  };
  B.on($('#pauseBanner'), 'submit', async (ev) => {
    const form = ev.target;
    const action = form.getAttribute('action') || '';
    if (!action.startsWith('/_hub/')) return;
    ev.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    if (ev.submitter?.name) body.append(ev.submitter.name, ev.submitter.value);
    try {
      const r = await fetch(action, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) throw new Error(String(r.status));
      const out = await r.json().catch(() => null);
      if (out?.pause) renderPause(out.pause);
    } catch { toast('Could not reach the hub. Is the host awake?'); }
  });
  // docs/adr/2026-11-16-1930-a-joined-boards-prompts-show-on-the-board.md
  // The board session's pending prompts (domain.mjs withHub's prompts) as the strip under the pause banner
  // (ui-prompts.js promptStrip), answered through prompts.js; an answered row fades until the next board drops it.
  const prompts = PromptAnswers.wire(B, { list: () => state.board?.prompts || [], paint: () => renderPrompts(), notify: toast });
  function renderPrompts() {
    const el = $('#promptStrip');
    const html = BoardUI.promptStrip(state.board?.prompts || [], { state: prompts.state, answered: (p) => !prompts.shows(p) });
    el.hidden = !html;
    BoardUI.setHTML(el, html);
  }
  // The host answered a board load (a 304 included) or a tap: the header's time starts again and the live counts lift from quiet.
  function landed() {
    state.fresh = { at: new Date().toISOString() };
    renderStatus();
  }
  B.tick(() => { if (!document.hidden) renderStatus(); });
  // Every live status counts up in place (ui-progress-bar.js recount).
  B.tick(() => { if (!document.hidden) BoardUI.recount(document); }, 2);
  const githubHeader = (d) => (d.remote ? `<span class="lane-github">${remoteLine(d.remote, { links: d.links })}</span>`
    : `<span class="lane-github">${githubLine(d.checks, { links: d.links })}${githubRefresh(d.checks)}</span>`);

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
  // The send's answer carries the board with the request on it, which draws the spinner.
  const askGitHub = () => B.send('check-github', {}).catch(() => toast('Could not ask Claude to check GitHub'));
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('[data-check-github]');
    if (!b) return;
    ev.preventDefault();
    if (state.link === 'online' && state.board && !pendingCheck(state.board.checks)) askGitHub();
  });

  // docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
  // The board menu, which the board's name opens, and its Join in terminal sheet (ui-header.js boardMenu, joinSheet). Each
  // repaints with the header's status while open, so a start, the session's watcher or the link going down shows at once.
  // The menu shows its rows, or the Show row's second level in their place (ui-header.js boardShowMenu;
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md): level, which each opening resets.
  const menu = $('#boardMenu');
  const menuOpen = $('#boardMenuOpen');
  const joinSheet = $('#joinSheet');
  let level = 'rows';
  const joinNow = () => BoardUI.joinState(state.board?.join, { watcher: state.board?.checks?.watcher, link: state.link });
  // The pause row reads the hub's pause for this board (B.pause): the owner's Pause board is manual 'board'.
  // The restart row shows while B.restart() gives the board's {title}: the hub runs its server (hub/restart-board.mjs restartable).
  let restarting = false;
  const menuOptions = () => {
    const pause = B.pause?.();
    const a = state.board?.arch;
    const waits = BoardUI.waitsRows(state.board?.orchestratorWaits || []);
    return {
      waits: { count: waits.length, tone: BoardUI.waitsTone(waits) },
      show: { words: BoardUI.filterWords(state.boardFilter), on: state.boardFilter.length > 0 },
      settings: headerControls(controls).settings,
      arch: a ? { running: Boolean(a.last?.running), at: a.last?.at } : null,
      pause: { paused: Boolean(pause?.paused), mine: pause?.manual === 'board', words: BoardUI.pauseUntilWords(pause?.resets_at) },
      restart: B.restart?.() ? { busy: restarting } : null,
    };
  };
  // The Show level's choices: All, then the filter's boxes, each counting the board's cards out of the New strip, with
  // Action needed the board's own count (ui-cards.js filterCounts).
  const showChoices = () => {
    const cards = state.board.items.filter((it) => !it.isNew);
    const counts = BoardUI.filterCounts(state.board, cards);
    return [{ id: 'all', name: 'All', count: cards.length, tone: '', on: !state.boardFilter.length },
      ...BoardUI.FILTER_BOXES.map(({ id, name, tone }) => ({ id, name, count: counts[id], tone, on: B.showsOnly(id) }))];
  };
  function renderJoin() {
    if (!menu.hidden) BoardUI.setHTML(menu, level === 'show' ? BoardUI.boardShowMenu(showChoices()) : BoardUI.boardMenu(joinNow(), menuOptions()));
    if (joinSheet.open) BoardUI.setHTML($('#joinBody'), BoardUI.joinSheet(state.board?.join, joinNow()));
  }
  // The menu is a popup (popup.js) anchored on the header's brand, the logo and the name, so it drops from the header's
  // edge: a tap outside it and the brand, or Escape, closes it, Escape focusing the name again.
  function showMenu(open) {
    level = 'rows';
    menu.hidden = !open;
    menuOpen.setAttribute('aria-expanded', String(open));
    renderJoin();
    if (open) Popup.open(menu, menuOpen.closest('.brand'), { onClose: menuClosed });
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
  // Pause board from the menu: the duration chips (HubKit.durationPicker, as Board Settings draws them) in a sheet, and
  // Resume at one tap, each posting {pause} to api/pause (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md).
  const pauseSheet = $('#pauseSheet');
  const pickers = HubKit.durationPickers(B);
  const closePause = () => BoardUI.closeSheet(pauseSheet, B.later);
  async function openPause() {
    pauseSheet.classList.remove('closing');
    BoardUI.setHTML($('#pauseBody'), '<p class="muted small">Loading…</p>');
    BoardUI.openSheet(pauseSheet);
    try {
      const r = await fetch(B.site.url('api/settings'), { headers: { accept: 'application/json' } });
      const { pause_choices: choices } = await r.json();
      if (!B.alive() || !pauseSheet.open) return;
      const now = Date.now();
      const until = (ms) => BoardUI.pauseUntilWords(ms === null ? 'forever' : new Date(now + ms).toISOString());
      $('#pauseBody').innerHTML = HubKit.durationPicker({ id: 'pauseMenu', title: 'Pause board', icon: '', action: B.site.url('api/pause'), name: 'pause', button: 'Resume',
        choices: choices.map((c) => ({ value: c.value, label: c.label, until: until(c.ms) })) });
      pickers.painted();
    } catch { if (B.alive()) $('#pauseBody').textContent = 'Could not load the choices. Is the host awake?'; }
  }
  async function sendPause(pause, said) {
    try {
      const r = await fetch(B.site.url('api/pause'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pause }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not save. Is the host awake?');
      if (!B.alive()) return;
      toast(said);
      await B.loadBoard();
    } catch (e) { if (B.alive()) toast(e.message); }
  }
  // Restart board from the menu asks the hub (POST /_hub/restart-board), not the board, so it works while the board's own
  // server is stuck or down; the page waits out the restart as it does any (ui.js fetchJSON).
  async function restartBoard() {
    const { title } = B.restart();
    if (restarting || !(await B.confirm(`This stops ${title}’s session mid-task, along with any agent it started, then restarts its server; the hub starts its orchestrator again when something waits on it. Its tasks and threads stay. For a stuck board. Restart ${title}?`))) return;
    restarting = true;
    renderJoin();
    let said;
    try {
      const r = await fetch('/_hub/restart-board', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ route: B.route }) });
      const out = await r.json().catch(() => null);
      said = r.ok && out ? `${out.title} is back up, and its session is listening.` : out?.error || `Could not restart ${title}. Is the host awake?`;
    } catch { said = `Could not restart ${title}. Is the host awake?`; }
    restarting = false;
    if (!B.alive()) return;
    renderJoin();
    toast(said);
  }
  B.on(menu, 'click', (ev) => {
    const hit = (sel) => ev.target.closest(sel);
    if (hit('[aria-disabled="true"]')) { ev.preventDefault(); return; }
    // Show and the back row swap the menu's contents, focus going to the row that swaps them back. The old rows leave
    // first: patched in place, the tapped button would become another row while the later listeners on the menu
    // (app-waits.js, app-arch.js) still read it as this click's target.
    if (hit('[data-show-open], [data-show-back]')) {
      level = hit('[data-show-open]') ? 'show' : 'rows';
      menu.replaceChildren();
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
    if (!hit('[data-waits], [data-join-open], #settingsLink, [data-arch-sheet], [data-pause-open], [data-pause-resume], [data-restart-board]')) return;
    showMenu(false);
    if (hit('[data-restart-board]')) restartBoard();
    if (hit('[data-join-open]')) openJoin();
    if (hit('[data-pause-open]')) openPause();
    if (hit('[data-pause-resume]')) sendPause('off', 'Resumed. New work starts again.');
  });
  B.on(pauseSheet, 'click', (ev) => { if (BoardUI.onBackdrop(ev, pauseSheet) || ev.target.closest('#pauseClose')) closePause(); });
  B.on(pauseSheet, 'submit', (ev) => {
    ev.preventDefault();
    const pause = ev.submitter?.value ?? ev.target.querySelector('input[type="hidden"]')?.value;
    closePause();
    sendPause(pause, 'Paused. New work on this board waits.');
  });
  B.atUnmount(BoardUI.swipeToDismiss(pauseSheet));
  B.on(pauseSheet, 'cancel', (ev) => { ev.preventDefault(); closePause(); });
  B.keepSheet('pause', pauseSheet, () => true, openPause);
  function openJoin() {
    joinSheet.classList.remove('closing');
    BoardUI.openSheet(joinSheet);
    renderJoin();
  }
  B.keepSheet('join', joinSheet, () => true, openJoin);
  const closeJoin = () => BoardUI.closeSheet(joinSheet, B.later);
  B.on($('#joinClose'), 'click', closeJoin);
  B.on(joinSheet, 'click', (ev) => {
    if (BoardUI.onBackdrop(ev, joinSheet)) { closeJoin(); return; }
    if (ev.target.closest('[data-join-copy]')) {
      Promise.resolve().then(() => navigator.clipboard.writeText(state.board.join.command)).then(() => toast('Copied'), () => toast('Couldn’t copy'));
    }
  });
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
  // waits in the outbox as waiting for the host, and goes out once the link is back
  // (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md).
  function setLink(link) {
    const was = state.link;
    state.link = link;
    if (link !== 'reconnecting') controls.boardSettled = true;
    B.root.classList.toggle('offline', link !== 'online');
    document.documentElement.classList.toggle('link-offline', link === 'offline');
    BoardUI.repaintLogoDot?.();
    applyControls();
    renderStatus();
    if ((was === 'online') !== (link === 'online')) B.linkChanged();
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

  // The header refresh reloads the board and its open threads; only the GitHub ↻ asks Claude to check GitHub.
  // Offline, it retries the board load instead.
  B.on($('#refresh'), 'click', () => {
    if (state.link === 'offline') { reconnect(); return; }
    reloading(() => B.loadBoard({ via: 'refresh' }));
  });

  Object.assign(B, { renderHeader, renderStatus, landed, githubHeader, linkUp, linkDown, headerWired });
});
