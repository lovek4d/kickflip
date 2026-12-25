// A task's Build button and its build sheet: the build's output as it runs, over Kill, Rebuild and Visit or Install.
// Needs app-core.js, app-threads.js and ui-try.js.
// [One Build button carries a task's build](../../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
globalThis.BoardView.part((B) => {
  const { $, state, toast } = B;
  const { BoardUI } = /** @type {any} */ (globalThis);
  const { buildOf, buildFoot, killAsk } = BoardUI;
  const sheet = $('#buildSheet');
  const body = sheet.querySelector('.reader-body');
  const LOG_MS = 2000;
  // key: the task the sheet shows. drawn: its build as last drawn, so a build that ended or started again has its output
  // read once more. following: whether the output keeps to its end, which it does until the reader scrolls up from it.
  let key = null;
  let drawn = null;
  let following = true;
  // output: the build's output as last read (board/build-output.mjs readOutput), and readAt, this device's time then.
  let output = null;
  let readAt = 0;
  let reading = 0;
  let stopReading = null;
  let stopCounting = null;
  const itemOf = (of) => state.board?.items.find((i) => i.key === of);
  const showing = () => sheet.open && !sheet.classList.contains('closing');
  const close = () => BoardUI.closeSheet(sheet, B.later);
  const toEnd = () => { if (following) body.scrollTop = body.scrollHeight; };

  // The host's time now, by its own clock, whatever this device's says.
  const hostNow = () => output.now + Date.now() - readAt;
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
    stopCounting = B.later(1000, count); // poll: build-now
  }
  function paintOutput() {
    const { text, truncated, times, started } = output;
    // The newline that ends the output starts no row.
    const rows = text ? BoardUI.outputLines(text.replace(/\n$/, '').split('\n'), times) : counting() ? [] : [{ at: null, html: 'No output yet.' }];
    // The counting row, the last of timed output, which count() fills and shows.
    if (started !== undefined) rows.push({ at: counting() ? hostNow() - started : 0, cls: 'build-now', html: '<i></i><span class="build-words"></span>' });
    BoardUI.setHTML(body, `${truncated ? '<p class="muted">The end of the output. The host keeps all of it in the board’s data/try.</p>' : ''}<div class="build-log" aria-label="Build output">${BoardUI.timedLines(rows, { mode: 'wallTime' })}</div>`);
    count();
    toEnd();
  }

  // The build's output (GET /api/try/log), read again while it builds and after a read that got no answer. One with no output yet answers 404.
  async function readLog() {
    const n = ++reading;
    stopReading?.();
    let answer = null;
    try {
      const r = await fetch(B.site.url(`api/try/log?key=${encodeURIComponent(key)}`), { cache: 'no-store' });
      if (r.ok) answer = await r.json();
      else if (r.status === 404) answer = { text: '', truncated: false };
    } catch {}
    if (n !== reading || !B.alive() || !showing()) return;
    if (answer) {
      output = answer;
      readAt = Date.now();
      paintOutput();
    }
    if (drawn.phase === 'building' || !answer) stopReading = B.later(LOG_MS, readLog); // poll: build-log
  }
  // The build the sheet shows for a task, or null: none is out, or the task is gone.
  const shownOf = (of) => {
    const it = itemOf(of);
    const build = it && buildOf(it);
    return build && !['idle', 'unread'].includes(build.phase) ? build : null;
  };
  // The open sheet follows its task's build on every board, and closes once there is none.
  function renderBuild() {
    if (!showing()) return;
    const build = shownOf(key);
    if (!build) { close(); return; }
    const fresh = !drawn || drawn.phase !== build.phase || drawn.since !== build.since;
    // A build started again fills the sheet from its first line, once its output is read.
    if (drawn && drawn.since !== build.since) { following = true; output = null; BoardUI.setHTML(body, ''); }
    drawn = build;
    count();
    sheet.querySelector('.reader-ref').textContent = [itemOf(key).ref, build.sha?.slice(0, 7)].filter(Boolean).join(' · ');
    sheet.querySelector('.reader-live').hidden = build.phase !== 'building';
    BoardUI.setHTML(sheet.querySelector('.build-foot'), buildFoot(build));
    toEnd();
    if (fresh) readLog();
  }
  B.renderBuild = renderBuild;
  function open(of) {
    if (!shownOf(of)) return;
    key = of;
    drawn = null;
    output = null;
    following = true;
    BoardUI.setHTML(body, '');
    BoardUI.cutClose(sheet);
    BoardUI.openSheet(sheet, { modal: !BoardUI.paneShows() });
    renderBuild();
  }
  B.keepSheet('build', sheet, () => key, open);

  // Sends a Build, Rebuild or Kill: button waits until a board shows the build changed
  // (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md), while the tap's line in the thread reads
  // sending… until the hub answers (B.postTap). A Build past the hub's Maximum parallel builds is a dialog naming it, and
  // leaves no line.
  async function send(of, button, { kill = false, quiet = false } = {}) {
    const face = () => JSON.stringify(itemOf(of)?.try);
    const before = face();
    let capped = null;
    const post = async () => {
      const r = await BoardUI.throughRestart(() => fetch(B.site.url(kill ? 'api/try/kill' : 'api/try'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: of }) }));
      const out = await r.json();
      if (!r.ok && out.ask === 'cap') capped = out.error;
      else if (!r.ok) throw new Error(out.error || `The hub refused the ${kill ? 'Kill' : 'build'}.`);
    };
    try {
      const sent = B.spinUntil(button, { send: post, shows: () => capped !== null || face() !== before, quiet });
      B.postTap(of, kill ? 'Build killed' : 'Build started', sent.then(() => { if (capped) throw new Error('nothing sent'); }));
      await sent;
      if (capped) { await B.notice(capped); return; }
    } catch (error) {
      toast(error.message || `Could not ${kill ? 'kill' : 'start'} it. Is the host awake?`);
    }
    B.reload();
  }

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
    if (rebuild) { send(key, rebuild); return; }
    const kill = ev.target.closest('[data-build-kill]');
    if (!kill) return;
    const of = key;
    if (!(await B.confirm(killAsk(itemOf(of).ref, drawn), { ok: 'Kill' })) || !B.alive()) return;
    send(of, kill, { kill: true });
  });
  B.on(body, 'scroll', () => { following = body.scrollHeight - body.scrollTop - body.clientHeight < 40; });
  B.atUnmount(BoardUI.swipeToDismiss(sheet));
  B.on(sheet, 'cancel', (ev) => { ev.preventDefault(); close(); });
});
