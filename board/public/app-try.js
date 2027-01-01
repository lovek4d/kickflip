// A task's or main's Build button and its build sheet: the build's output as it runs, over Kill, Rebuild or Bump, and
// Visit or Install.
// Needs app-core.js, app-threads.js and ui-try.js.
// [One Build button carries a task's build](../../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
globalThis.BoardView.part((B) => {
  const { $, state } = B;
  const { BoardUI } = /** @type {any} */ (globalThis);
  const { buildOf, mainBuild, buildFoot, killAsk, changes, pastNote, onceOnline } = BoardUI;
  const sheet = $('#buildSheet');
  const body = sheet.querySelector('.reader-body');
  // key: the task the sheet shows, or main. drawn: its build as last drawn. following: whether the output keeps to its
  // end, which it does until the reader scrolls up from it. refusal: why the hub refused the last tap on main's build.
  let key = null;
  let refusal = '';
  let drawn = null;
  let following = true;
  // output: the build's output as last drawn, from the page's copy (ui-live-logs.js kept.outputs), or null for none yet.
  let output = null;
  let reading = false;
  let stopCounting = null;
  const offline = () => state.link !== 'online';
  const itemOf = (of) => state.board?.items.find((i) => i.key === of);
  const showing = () => sheet.open && !sheet.classList.contains('closing');
  const close = () => BoardUI.closeSheet(sheet, B.later);
  const toEnd = () => { if (following) body.scrollTop = body.scrollHeight; };

  // The host's time now, by its own clock, whatever this device's says. Out of reach, it is the time of the copy, so
  // nothing counts on.
  const hostNow = () => output.now + (offline() ? 0 : Date.now() - output.readAt);
  // Whether the build is running, past its wait for a turn on the host, and its output says since when.
  const counting = () => drawn.phase === 'building' && !drawn.waits && output.started !== undefined;
  // The output's last row while the build runs: the time so far, and how long nothing new has come once that is a minute.
  function count() {
    stopCounting?.();
    if (!B.alive() || !showing() || !output) return;
    // Output from before the times were kept has no such row.
    const row = body.querySelector('.build-now');
    if (!row) return;
    row.hidden = !counting();
    if (row.hidden) return;
    const now = hostNow();
    row.querySelector('.tl-at').dataset.at = BoardUI.buildClock(Math.max(0, now - output.started));
    row.querySelector('.build-words').dataset.words = output.last === null ? BoardUI.withCount('No output yet', output.started, now)
      : now - output.last < 60_000 ? 'building…' : BoardUI.withCount('no new output', output.last, now);
    if (!offline()) stopCounting = B.later(1000, count); // poll: build-now
  }
  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  // The output as the page's copy has it, drawn as the copy takes on more; an earlier build's is not this one's.
  // prepended: the new lines are above those shown, which stay where they are.
  function paintOutput(prepended = false) {
    const held = state.kept.outputs.get(key)?.build;
    output = held?.since === drawn.since ? held : null;
    if (!output) {
      BoardUI.setHTML(body, offline() ? `<p class="muted">${onceOnline('The output')}</p>` : '');
      return;
    }
    const { text, start, times, started } = output;
    const fromEnd = body.scrollHeight - body.scrollTop;
    // The newline that ends the output starts no row.
    const rows = text ? BoardUI.outputLines(text.replace(/\n$/, '').split('\n'), times) : counting() ? [] : [{ at: null, html: 'No output yet.' }];
    // The counting row, the last of timed output, which count() fills and shows.
    if (started !== undefined) rows.push({ at: 0, cls: 'build-now', html: '<i></i><span class="build-words"></span>' });
    BoardUI.setHTML(body, `${offline() ? pastNote(output.live && output.readAt, start > 0 && 'Earlier output') : ''}<div class="build-log" aria-label="Build output">${BoardUI.timedLines(rows, { mode: 'wallTime' })}</div>`);
    count();
    if (prepended) body.scrollTop = body.scrollHeight - fromEnd;
    toEnd();
  }
  // Scrolled up to within a screen of the copy's first line, the output before it is read from the host and drawn above.
  async function readEarlier() {
    if (reading || following || !output?.start || offline() || body.scrollTop > body.clientHeight) return;
    const of = key;
    reading = true;
    let more = false;
    try { more = await B.outputBefore(of); } catch { /* the next scroll asks again */ }
    reading = false;
    if (!more || !B.alive() || !showing() || key !== of) return;
    paintOutput(true);
    readEarlier();
  }
  B.repaintBuild = (keys) => { if (showing() && keys.includes(key)) paintOutput(); };
  // Whether the build sheet is scrolled up in the output of a task or main, so its copy keeps what it holds above its cap.
  B.buildReadBack = (of) => showing() && key === of && !following;
  // The build the sheet shows for a task or main, or null: none is out, or the task is gone.
  const shownOf = (of) => {
    if (of === 'main') return mainBuild(state.board?.main);
    const it = itemOf(of);
    const build = it && buildOf(it);
    return build && !['idle', 'unread'].includes(build.phase) ? build : null;
  };
  // The open sheet follows its build on every board, and closes once there is none.
  function renderBuild() {
    if (!showing()) return;
    const build = shownOf(key);
    if (!build) { close(); return; }
    // A build started again fills the sheet from its first line.
    if (drawn && drawn.since !== build.since) following = true;
    drawn = build;
    paintOutput();
    const main = key === 'main';
    sheet.querySelector('#buildTitle').textContent = main ? state.board.main.branch : 'Build';
    sheet.querySelector('.reader-ref').textContent = [!main && itemOf(key).ref, build.sha?.slice(0, 7), build.older && build.olderSha && `${build.olderSha} still up`].filter(Boolean).join(' · ');
    sheet.querySelector('.reader-live').hidden = build.phase !== 'building';
    sheet.setAttribute('data-build-of', key);
    BoardUI.setHTML(sheet.querySelector('.build-foot'), buildFoot(build, refusal, B.site.root));
    changes.draw();
    toEnd();
  }
  B.renderBuild = renderBuild;
  function open(of) {
    if (!shownOf(of)) return;
    key = of;
    refusal = '';
    drawn = null;
    output = null;
    following = true;
    BoardUI.setHTML(body, '');
    BoardUI.cutClose(sheet);
    BoardUI.openSheet(sheet, { modal: !BoardUI.paneShows() });
    renderBuild();
    B.askLogs();
  }
  B.keepSheet('build', sheet, () => key, open);

  // Sends a Build, Rebuild or Kill: button waits until a board shows the build changed
  // (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md) or the tap ends without going, while the
  // tap's line in the thread pulses until the hub has it (app-threads.js soloTap). kill: a Kill's {build}, the name of
  // the build it was tapped on
  // ([A Kill names the build it was tapped on](../../docs/adr/2026-12-31-1611-a-kill-names-the-build-it-was-tapped-on.md)).
  async function send(of, button, { kill = null, quiet = false } = {}) {
    const face = () => JSON.stringify(itemOf(of)?.try);
    const before = face();
    let ended = false;
    await B.spinUntil(button, { send: async () => { ended = !(await B.soloTap(of, kill ? 'kill' : 'build', kill ?? {})); }, shows: () => ended || face() !== before, quiet });
    if (B.alive()) B.reload();
  }

  // Sends main's Rebuild or Bump until the hub takes or refuses it (changes.js). Main has no thread for the tap's line, so
  // its button waits until a board shows the build changed, red from the first failed try, and a refusal reads in the
  // sheet's foot until the next tap, or in a toast with the sheet closed.
  async function sendMain(act) {
    const say = (words) => { refusal = words; renderBuild(); };
    say('');
    const face = () => JSON.stringify(mainBuild(state.board?.main));
    const before = face();
    const post = async () => {
      const url = B.site.url('api/try');
      const { why } = await changes.send({ url, name: `${url} main`, at: `[data-build-of="main"] ${act}`, tap: true, quiet: true, body: { key: 'main' } });
      if (why) throw new Error(why);
    };
    try { await B.spinUntil(sheet.querySelector(act), { send: post, shows: () => face() !== before }); } catch (e) {
      if (B.alive() && showing() && key === 'main') say(e.message); else changes.toast(`Main wasn’t built: ${e.message}`);
    }
    if (B.alive()) B.reload();
  }

  // Install, wherever a page draws it as a link marked data-install: it opens once, then waits (ui-try.js).
  const served = async (file) => {
    const r = await fetch(B.site.url(`api/installs?file=${encodeURIComponent(file)}`), { cache: 'no-store' });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
  };
  B.on(B.root, 'click', (ev) => {
    const link = ev.target.closest('a[data-install]');
    if (link && !BoardUI.openInstall(link.getAttribute('href'), served)) ev.preventDefault();
  });
  B.atUnmount(BoardUI.onInstall(renderBuild));
  B.checkInstalls = BoardUI.checkInstalls;
  B.on(B.root, 'click', (ev) => {
    const start = ev.target.closest('button[data-build]');
    const shown = ev.target.closest('button[data-build-open]');
    if (!start && !shown) return;
    ev.preventDefault();
    if (start) send(start.dataset.build, start, { quiet: true });
    else open(shown.dataset.buildOpen);
  });
  B.on(sheet, 'click', async (ev) => {
    if (BoardUI.onBackdrop(ev, sheet) || ev.target.closest('[data-build-close]')) { close(); return; }
    const rebuild = ev.target.closest('[data-build-rebuild]');
    if (key === 'main' && (rebuild || ev.target.closest('[data-build-bump]'))) { sendMain(rebuild ? '[data-build-rebuild]' : '[data-build-bump]'); return; }
    if (rebuild) { send(key, rebuild); return; }
    const kill = ev.target.closest('[data-build-kill]');
    if (!kill) return;
    const of = key;
    // The build on the sheet as Kill was tapped, which a newer one may replace while the dialog asks.
    const named = { build: drawn.id ?? null };
    if (!(await B.confirm(killAsk(itemOf(of).ref, drawn), { ok: 'Kill' })) || !B.alive()) return;
    send(of, kill, { kill: named });
  });
  B.on(body, 'scroll', () => { following = body.scrollHeight - body.scrollTop - body.clientHeight < 40; readEarlier(); });
  B.atUnmount(BoardUI.swipeToDismiss(sheet));
  B.on(sheet, 'cancel', (ev) => { ev.preventDefault(); close(); });
});
