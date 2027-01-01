// The reader sheet (docs/adr/2026-11-04-2345-a-builders-log-and-notes-open-in-a-sheet.md): a run's notes (ui-threads.js
// runRow), a card's or a wave's Notes (app-cards.js, app-lanes.js) and a script's output log open over the board in one
// sheet. A notes.html?item= URL opens here too, over its task's card, whatever way it was reached (focusNotes;
// docs/adr/2026-12-18-1857-notes-prototypes-and-visuals-open-only-in-the-sheet.md). It closes on its ✕, Escape, a tap on
// the dim area (from 900px it is not modal: no dim area, and the left pane stays live). It makes no history entry.
// A card page, a log or notes opened while it shows one the owner opened opens over it, a page of its own (ui-sheet.js
// pushPage) with its layer: its ✕, Escape, a swipe and a tap on the dim area show the page beneath again as it was, and
// only the last closes the sheet. One it already holds comes to the top. A question of the board opens the questions sheet stacked on it; any other link
// closes it first, then opens through the shell.
// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md: whatever it shows that grows
// (a run's notes, a card's notes, a log) follows its end while read there; scrolled up it stays put and a pill counts
// the lines that came, "↓ 3 new lines", whose tap returns to the end and follows again. A dot right of the title pulses
// while the run it shows is live.
// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md: a card page, a prototype round's page or a
// visual (router.js isCardPage), opens here too (openPage), whatever way it was reached: its body the page in a frame,
// its header the kind, the card's ref and the page's title, and the card's Round pill for a prototype.
// From 900px the sheet widens for a page (.reader-page); on a phone it is the modal sheet near full height. A link in
// the page to another card page of this board opens over it, as any link in the sheet does.
BoardView.part((B) => {
  const { $, state } = B;
  const { KEPT, esc, markdown, linkText, refWords, runActivity, threadPages, pageVersions, fetchJSON, pageCopy, copyNote, onceOnline, stepsAbove, logOwner, keptRun, pastNote, downLanding, prototypeParts, keptViewer, notesMarkdown, showFolds, toggleFolds } = BoardUI;
  const sheet = $('#readerSheet');
  let body = sheet.querySelector('.reader-body');
  const tools = sheet.querySelector('.reader-tools');
  const more = sheet.querySelector('.reader-new');
  // Under an earlier version of a visual or a prototype, the button that opens the newest.
  const foot = sheet.querySelector('.reader-foot');
  let opened = 0;
  let modal = true;
  const dot = sheet.querySelector('.reader-live');
  // The script log the sheet shows, its file's name, else null.
  let logFile = null;
  // The run the sheet shows, {key, run, view, loaded, report, markdown, told, activity, more, gone, subagents, owed, asOf} as readRun
  // keeps them, loaded whether the device or the board has answered it yet, activity the steps from the oldest it has read to the
  // newest and more whether there may be earlier ones, owed whether its activity is still to come, asOf when that of a run
  // that worked on was read, and lane, the lane its Activity narrows to (all, main or a subagent's), else null.
  let runView = null;
  // How what the sheet shows follows its end: {following, unseen, lines, html, live, source}, lines how many it holds
  // and html what it drew, unseen how many came while scrolled up, live whether a run it shows works on, source whether
  // Source is on (undefined where there is no Source), back where its first draw goes, as readAt saved it, for one
  // reopened; else null.
  let flow = null;
  let stopReading = null;
  // The card whose notes the sheet shows, else null.
  let notesKey = null;
  // Whether the open sheet's notes follow the opened card (followCardNotes), as opposed to a view the owner opened.
  let autoNotes = false;
  // The card page the sheet shows, {url, q, listed, title, top}, listed whether the Round sheet is out and top a
  // preview's own scroll as it last sent it, else null.
  let page = null;
  // The pages under the one shown, bottom first, each {body, logFile, runView, flow, notesKey, page, title, ref, scroll}:
  // its body kept, hidden, so a framed page keeps running where it was.
  const under = [];

  const atEnd = () => body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  const toEnd = () => { body.scrollTop = body.scrollHeight; };
  const countLines = (text) => text.split('\n').filter((l) => l.trim()).length;
  const newFlow = (more = {}) => ({ following: true, unseen: 0, lines: null, live: false, source: undefined, back: null, ...more });
  // Whether the next draw is a view's first, which opens where the view starts rather than where one was read to.
  const opening = () => flow.lines === null && !flow.back;
  // The pill, the dot and the Source toggle, as flow has them.
  function drawFlowTools() {
    const pill = Boolean(flow && !flow.following && flow.unseen);
    more.hidden = !pill;
    if (pill) more.textContent = `↓ ${flow.unseen} new ${flow.unseen === 1 ? 'line' : 'lines'}`;
    dot.hidden = !flow?.live;
    if (page) return;
    const views = runView?.view ? Object.entries({ ...(runView.report === null ? {} : { report: 'Report' }), notes: 'Notes', activity: 'Activity' })
      .map(([v, name]) => `<button type="button" data-reader="view" data-view="${v}" aria-pressed="${runView.view === v}">${name}</button>`).join('') : '';
    const source = flow?.source === undefined || runView?.view === 'activity' ? '' : `<button type="button" data-reader="source" aria-pressed="${flow.source}">Source</button>`;
    tools.innerHTML = views + source;
  }
  // html into the body, holding `lines` lines: at the end it follows, scrolled up it stays and counts what came. The
  // same html again draws nothing, so a read that brought nothing new leaves the body as it is. A <details> the reader
  // opened, such as a denial's, stays open through a redraw, matched by its summary's text. prepended: the new lines are
  // above those shown, which stay where they are, and none counts as come.
  function drawFlow(html, lines, prepended = false) {
    if (flow.html === html) return;
    flow.html = html;
    const { back } = flow;
    if (back) flow.following = back.following;
    flow.back = null;
    // A fold opened in a task's notes grows them with no scroll event.
    if (notesKey !== null && !back && flow.lines !== null) flow.following &&= atEnd();
    const top = back ? back.top : body.scrollTop;
    const fromEnd = prepended ? body.scrollHeight - top : null;
    if (!prepended && flow.lines !== null && !flow.following && lines > flow.lines) flow.unseen += lines - flow.lines;
    flow.lines = lines;
    const open = new Set([...body.querySelectorAll('details[open] > summary')].map((s) => s.textContent));
    body.innerHTML = html;
    for (const s of body.querySelectorAll('details > summary')) if (open.has(s.textContent)) s.parentElement.setAttribute('open', '');
    if (notesKey !== null) showFolds(body, B.site.url(notesKey));
    if (flow.following) toEnd(); else body.scrollTop = prepended ? body.scrollHeight - fromEnd : top;
    drawFlowTools();
  }
  function follow() {
    flow.following = true;
    flow.unseen = 0;
    toEnd();
    drawFlowTools();
  }

  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  const offline = () => state.link !== 'online';
  const ownerOf = (file) => logOwner(file, state.board, state.threadCache);
  const outputOf = (key) => state.kept.outputs.get(key)?.scripts?.[logFile];
  const logText = (text) => (text ? `<pre class="reader-text">${esc(text)}</pre>` : '<p class="muted reader-empty">The log is empty so far.</p>');
  function paintLog(key, prepended = false) {
    const output = outputOf(key);
    if (!output) {
      if (offline()) body.innerHTML = `<p class="muted">${onceOnline('The output')}</p>`;
      return;
    }
    const past = offline() ? pastNote(output.live && output.readAt, output.start > 0 && 'Earlier output') : '';
    drawFlow(past + logText(output.text), countLines(output.text), prepended);
  }
  // Within a screen of the top of an output the page's copy keeps, what came before is read and drawn above it.
  let readingLog = false;
  async function readLogEarlier() {
    const key = ownerOf(logFile);
    if (readingLog || flow.following || offline() || !outputOf(key)?.start || body.scrollTop > body.clientHeight) return;
    const n = opened;
    readingLog = true;
    let came = false;
    try { came = await B.outputBefore(key, logFile); } catch { /* the next scroll asks again */ }
    readingLog = false;
    if (came && n === opened) paintLog(key, true);
  }
  // The log the sheet shows: an open task's script's from the page's copy, which draws it again as it takes on more
  // (refreshLog), and any other's from the host (GET /api/log, its last 256 KiB), read again every 3 seconds while it shows.
  async function readLog(n, shown = null) {
    const key = ownerOf(logFile);
    if (key !== undefined) { paintLog(key); return; }
    let answer;
    try {
      const r = await fetch(B.site.url(`api/log?file=${encodeURIComponent(logFile)}`), { cache: 'no-store' });
      answer = { ok: r.ok, ...(await r.json()) };
    } catch { answer = null; }
    if (n !== opened) return;
    if (answer && !answer.ok) { body.innerHTML = `<p class="muted">${esc(answer.error || 'Could not load this log.')}</p>`; return; }
    if (!answer && shown === null) body.innerHTML = `<p class="muted">${onceOnline('This log')}</p>`;
    if (answer && answer.text !== shown) drawFlow(logText(answer.text), countLines(answer.text));
    stopReading = B.later(3000, () => readLog(n, answer ? answer.text : shown)); // poll: run-log
  }

  // What the sheet shows, kept beneath, its body hidden.
  function keepView() {
    under.push({ body, logFile, runView, flow, notesKey, page, title: sheet.querySelector('#readerTitle').textContent, ref: sheet.querySelector('.reader-ref').textContent, scroll: body.scrollTop });
    sheet.querySelector('.ps-sheet')?.remove();
    body.hidden = true;
  }
  // What the sheet shows, kept under a fresh body for the page opening over it.
  function stackView() {
    keepView();
    body.insertAdjacentHTML('beforebegin', '<div class="reader-body" tabindex="0"></div>');
    body = body.previousElementSibling;
    B.on(body, 'scroll', scrolled);
  }
  // The page beneath, in place of the one shown.
  function unstackView() {
    body.remove();
    showView(under.pop());
  }
  // A view kept beneath, shown again as it was; a log, a card's notes or a run takes on what came since.
  function showView(view) {
    opened++;
    stopReading?.();
    sheet.querySelector('.ps-sheet')?.remove();
    ({ body, logFile, runView, flow, notesKey, page } = view);
    body.hidden = false;
    body.scrollTop = view.scroll;
    sheet.querySelector('#readerTitle').textContent = view.title;
    sheet.querySelector('.reader-ref').textContent = view.ref;
    sheet.classList.toggle('reader-page', Boolean(page));
    drawFlowTools();
    foot.hidden = true;
    if (page) { paintPage(); returnFrame(); }
    if (logFile) readLog(opened);
    if (runView) readRun(opened);
    if (notesKey) readNotes(opened);
  }
  function dropUnder() {
    for (const view of under.splice(0)) view.body.remove();
  }
  // The view match picks, if the sheet holds it, comes to the top as it was, with no second copy, and is the owner's.
  // → whether it did.
  function resurface(match) {
    if (!sheet.open || sheet.classList.contains('closing')) return false;
    if (!match({ logFile, runView, notesKey, page })) {
      const at = under.findIndex(match);
      if (at < 0) return false;
      const [view] = under.splice(at, 1);
      keepView();
      showView(view);
    }
    autoNotes = false;
    BoardUI.openSheet(sheet, { modal });
    return true;
  }
  // Opened over a view the owner opened (ui-sheet.js owned), the page opens over it; else the sheet shows it alone.
  // auto: the board opens it by itself.
  function show(title, ref, { auto = false } = {}) {
    BoardUI.cutClose(sheet);
    const over = sheet.open && BoardUI.owned(sheet);
    opened++;
    stopReading?.();
    if (over) stackView(); else dropUnder();
    logFile = null;
    runView = null;
    flow = null;
    notesKey = null;
    autoNotes = false;
    page = null;
    sheet.classList.remove('reader-page');
    sheet.querySelector('#readerTitle').textContent = title;
    sheet.querySelector('.reader-ref').textContent = ref;
    tools.innerHTML = '';
    more.hidden = true;
    dot.hidden = true;
    foot.hidden = true;
    body.innerHTML = '<p class="muted">Loading…</p>';
    if (!sheet.open) modal = !BoardUI.paneShows();
    // Opened from another sheet it stacks on it; a page over the first stacks on the sheet.
    if (over) BoardUI.pushPage(sheet); else BoardUI.openSheet(sheet, { modal, auto });
    return opened;
  }
  // back: where a reopened view was read, as readAt saved it.
  function openLog(file, back = null) {
    if (resurface((v) => v.logFile === file)) return;
    const n = show('log', file);
    logFile = file;
    flow = newFlow({ back });
    readLog(n);
  }
  // docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
  // docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
  // docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
  // One run, opened from its line in the card's thread, in the views the tools switch between. Report, a reader's that
  // posted one: its report, opened at its top, which the report's own line opens first. Notes: the notes log its
  // agent keeps, sent whole each time it grows, with everything it was told in place, its brief first (ui-threads.js
  // runNotes), then the run's own lines from the card's thread (ui-threads.js runsOf).
  // Activity: the steps of its log, each tool call with its main argument and each text, newest at the bottom, the latest
  // at first and the earlier ones as the reader nears the top (readEarlier).
  // Its row opens it on Notes, or on Activity while its notes are empty. An open task's run draws from the page's copy,
  // again as that takes on more (refreshRun); any other's from GET /api/run, by card and start, read again as its card's
  // thread changes. A closing line ends the view once the run ended. key: the card;
  // run: the run's start, threadOf's `run`; section: a resumed row's (threadOf's `section`), null for the run's first.
  // back: as openLog's, with the lane its Activity narrowed to.
  function openRunNotes(key, run, section = null, view = null, back = null) {
    if (resurface((v) => v.runView?.key === key && v.runView.run === run && v.runView.section === section)) {
      // Asked for in another of its views, such as its report.
      if (view && view !== runView.view) {
        runView.view = view;
        const n = ++opened;
        stopReading?.();
        readRun(n);
      }
      return;
    }
    const n = show('notes', '');
    runView = { key, run, section, view, loaded: false, report: threadReport(key, run), markdown: null, told: [], activity: null, more: false, gone: false, subagents: [], lane: back?.lane ?? 'all' };
    flow = newFlow({ source: back?.source ?? false, back });
    readRun(n);
  }
  // [A device keeps the visuals and pictures of active tasks](../../docs/adr/2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md)
  // The report the run posted, from its line in the thread (thread-posts.mjs postReport), or null for none: the Report
  // view draws it at once, with the board out of reach too.
  const threadReport = (key, run) => (state.threadCache.get(key) || []).find((m) => m.kind === 'report' && m.link === `notes.html?run=${encodeURIComponent(run)}&report=1`)?.report ?? null;
  // A run opened at its brief takes the start of the agent launched from it, once there is one.
  const runOf = () => {
    const runs = BoardUI.runsOf(state.threadCache.get(runView.key) || []);
    const from = runs.findLast((r) => r.briefedAt === runView.run && r.run !== runView.run && !r.section);
    if (from) runView.run = from.run;
    return runs.find((r) => r.run === runView.run && r.section === runView.section);
  };
  const fetchRun = async (view, more = '') => {
    const r = await fetch(B.site.url(`api/run?key=${encodeURIComponent(view.key)}&run=${encodeURIComponent(view.run)}${more}`), { cache: 'no-store' });
    return { ok: r.ok, ...(await r.json()) };
  };
  // The steps before the oldest the view holds, read from the host into it, and into the page's copy where that holds the
  // run. → whether they came; rejects with the host out of reach
  async function readAbove(view) {
    const first = view.activity[0].id;
    const answer = await fetchRun(view, `&before=${encodeURIComponent(first)}`);
    if (!answer.ok) throw new Error(answer.error);
    const runs = state.kept.activity.get(view.key);
    const longer = stepsAbove(runs?.[view.run], first, answer);
    if (longer) state.kept.activity.set(view.key, { ...runs, [view.run]: longer });
    // A read since may have replaced the list.
    if (view.activity[0].id !== first) return false;
    Object.assign(view, { activity: [...answer.activity, ...view.activity], more: answer.more });
    return true;
  }
  // Within a screen of an Activity's top, the steps before the oldest held are read and drawn above it.
  async function readEarlier() {
    const view = runView;
    if (page || view?.view !== 'activity' || !view.activity?.length || !view.more || view.reading || offline() || !(body.scrollTop <= body.clientHeight)) return;
    const n = opened;
    view.reading = true;
    let came = null;
    try { came = await readAbove(view); } catch {}
    view.reading = false;
    if (n !== opened) return;
    if (came === null) { B.later(3000, () => { if (n === opened) readEarlier(); }); return; }
    const run = runOf();
    if (came && run) paintRun(run, true);
  }
  // The run from the page's copy into view. → whether the device keeps it
  function takeKept(view) {
    const run = keptRun(state.kept, view.key, view.run);
    if (!run) return false;
    // Steps the host answered before the copy had any stay until it does.
    Object.assign(view, run, { loaded: true, report: threadReport(view.key, view.run), owed: run.owed && !view.activity });
    return true;
  }
  async function takeAnswered(view, n) {
    let answer = null;
    try { answer = await fetchRun(view); } catch { /* a report from the thread shows without it */ }
    if (n !== opened) return false;
    // A refusal, such as the hub's word that the board is down, leaves a report from the thread as it is.
    if (answer && !answer.ok && view.report !== null) answer = null;
    if (answer && !answer.ok) { body.innerHTML = `<p class="muted">${esc(answer.error || 'Could not load this run.')}</p>`; return false; }
    if (answer) Object.assign(view, { loaded: true, owed: false, report: answer.report ?? null, markdown: answer.notes, told: answer.told ?? [], activity: answer.activity, more: Boolean(answer.more), gone: answer.activityGone, subagents: answer.subagents || [] });
    else if (!view.loaded && view.report === null) body.innerHTML = `<p class="muted">${onceOnline('This run')}</p>`;
    return true;
  }
  async function readRun(n) {
    stopReading?.();
    const run = runOf();
    const view = runView;
    // Read back to the oldest step the reader had, one reopened or scrolled up.
    const from = flow.back ? flow.back.from : flow.following ? undefined : view.activity?.[0]?.id;
    if (!takeKept(view)) {
      if (run && !view.loaded && view.view === 'report' && view.report !== null) paintRun(run);
      if (!await takeAnswered(view, n)) return;
    }
    if (view.loaded) view.view ??= view.markdown === null && !view.told.length ? 'activity' : 'notes';
    if (from) {
      try { while (view.more && !view.activity.some((s) => s.id === from) && await readAbove(view)); } catch { /* the reader scrolling up asks again */ }
      if (n !== opened) return;
    }
    // A thread still loading (a sheet reopened with the page) holds no run yet: it reads again, as does one the board
    // hasn't answered.
    if (run && view.loaded) {
      flow.live = run.state === 'running';
      paintRun(run);
    } else stopReading = B.later(3000, () => readRun(n)); // poll: run
  }
  // The run the open sheet shows again, once its task is among keys.
  function refreshRun(keys) { if (sheet.open && runView && flow && keys.includes(runView.key)) readRun(opened); }
  function refreshLog(keys) { if (sheet.open && logFile && keys.includes(ownerOf(logFile))) readLog(opened); }
  // Whether a view of the sheet is scrolled up in a run's activity, a script's output or a build's, so the page's copy
  // keeps what it holds of it above its cap (app-snapshot.js askLogs).
  const logReadBack = (row, key, id) => {
    if (row === 'outputs' && id === undefined) return B.buildReadBack(key);
    return sheet.open && [...under, { logFile, runView, flow }].some((v) => (row === 'outputs' ? v.logFile === id : v.runView?.key === key && v.runView.run === id) && !(v.flow.back ?? v.flow).following);
  };
  function paintRun(run, prepended = false) {
    const { view } = runView;
    sheet.querySelector('.reader-ref').textContent = `${run.agent} ${view}`;
    sheet.querySelector('#readerTitle').textContent = view === 'report' ? 'report' : 'notes';
    if (view === 'report') {
      const first = opening();
      const report = runView.report ?? '';
      drawFlow(!report ? '<p class="muted reader-empty">Could not load this report.</p>'
        : flow.source ? `<pre class="reader-raw">${esc(report)}</pre>` : `<article class="plan reader-md">${markdown(report, B.links(runView.key))}</article>`, countLines(report));
      if (first) { body.scrollTop = 0; flow.following = atEnd(); drawFlowTools(); }
      return;
    }
    if (!runView.loaded) { drawFlow('<p class="muted">Loading…</p>', 0); return; }
    const ended = ['briefed', 'running'].includes(run.state) ? null : `Run ${run.state === 'failed' ? 'failed' : 'finished'}`;
    if (view === 'activity' && runView.owed) {
      body.innerHTML = `<p class="muted">${offline() ? onceOnline('The activity') : 'Loading…'}</p>`;
      drawFlowTools();
      return;
    }
    if (view === 'activity') {
      const activity = runView.activity && runActivity(runView.activity, runView.subagents, { lane: runView.lane, links: B.links(runView.key) });
      const shown = !activity ? `<p class="muted reader-empty">${runView.gone ? 'Its activity log has expired: run logs are kept 7 days.' : 'This run keeps no activity log.'}</p>`
        : !activity.count ? '<p class="muted reader-empty">No steps yet.</p>'
        : `<div class="reader-activity">${activity.steps}</div>`;
      drawFlow(`${offline() ? pastNote(runView.asOf, runView.more && 'Earlier activity') : ''}${activity?.chips || ''}${shown}${ended ? `<p class="reader-end">${ended}</p>` : ''}`, (activity?.count || 0) + (ended ? 1 : 0), prepended);
      readEarlier();
      return;
    }
    const links = B.links(runView.key);
    const md = runView.markdown;
    const first = opening();
    const { told } = runView;
    const notes = md === null && !told.length ? '<p class="muted reader-empty">Nothing in its notes yet.</p>'
      : BoardUI.runNotes(md, told, { part: run.notes, links, source: flow.source });
    const end = ended ? `<p class="reader-end">${ended} · notes are complete</p>` : '';
    drawFlow(`${notes}<div class="reader-run">${BoardUI.runLines(run.lines, links)}</div>${end}`, countLines([md || '', ...told.map((e) => e.text)].join('\n')) + run.lines.length + (end ? 1 : 0));
    // [A resumed run opens a new row when other lines came between](../../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md):
    // a row of a resumed run opens at its own part of the notes.
    const part = first && body.querySelector('.reader-resumed');
    if (part) { body.scrollTop += part.getBoundingClientRect().top - body.getBoundingClientRect().top; flow.following = atEnd(); drawFlowTools(); }
  }
  // docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: a card's notes draw from state.notesCache, which the board's
  // sync keeps, at once and again whenever it brings them changed; a card the cache lacks (a Done page loaded later, a
  // first load still filling) loads its own.
  // drawn: the cards the open notes' rings name and their lanes then, so refreshNotes knows when one has moved.
  let drawn = { keys: [], lanes: '', md: '', note: '' };
  // They open at their top and follow once read to their end; the dot pulses while one of the card's runs works.
  // note: the line over notes painted from their copy, else ''.
  function paintNotes(key, md, ref, note = '') {
    sheet.querySelector('.reader-ref').textContent = `${ref} notes`;
    const links = B.links(key);
    const html = `<article class="plan reader-md">${notesMarkdown(md, links)}</article>`;
    const keys = BoardUI.ringKeys(html);
    drawn = { keys, lanes: BoardUI.ringLanes(keys, links), md, note };
    const first = opening();
    flow.live = cardWorks(key);
    drawFlow(note + (flow.source ? `<pre class="reader-raw">${esc(md)}</pre>` : html), countLines(md));
    if (first) { body.scrollTop = 0; flow.following = atEnd(); drawFlowTools(); }
  }
  // A card with no notes yet: its title and the words saying so, until the sync brings its notes (repaintNotes).
  function paintNoNotes(card) {
    sheet.querySelector('.reader-ref').textContent = `${card.ref} notes`;
    drawn = { keys: [], lanes: '', md: '', note: '' };
    drawFlow(`<h2>${linkText(card.title, B.links(card.key))}</h2><p class="muted reader-empty">Nothing in its notes yet</p>`, 2);
    drawFlowTools();
  }
  const cardWorks = (key) => BoardUI.runsOf(state.threadCache.get(key) || []).some((r) => r.state === 'running');
  const refOf = (key) => state.board?.items.find((i) => i.key === key)?.ref ?? key;
  // search: ?item=<key>. auto: the notes follow the opened card, and followCardNotes may swap them in place; otherwise the
  // owner opened them, and they stay.
  // back: as openLog's.
  function openNotes(search, { auto = false, back = null } = {}) {
    const key = new URLSearchParams(search).get('item');
    const shown = sheet.open && !sheet.classList.contains('closing');
    if (auto ? shown && notesKey === key : resurface((v) => v.notesKey === key)) return;
    let n;
    if (auto && shown && autoNotes && !under.length) {
      n = ++opened;
      notesKey = key;
      body.innerHTML = '<p class="muted">Loading…</p>';
    } else {
      n = show('notes', '', { auto });
      notesKey = key;
      autoNotes = auto;
    }
    flow = newFlow({ source: back?.source ?? false, back });
    readNotes(n);
  }
  // The notes the sheet shows, from the cache, else loaded.
  async function readNotes(n) {
    const key = notesKey;
    if (state.notesCache.has(key)) { paintNotes(key, state.notesCache.get(key), refOf(key)); return; }
    const card = state.board?.items.find((i) => i.key === key);
    if (card && !card.hasNotes) { paintNoNotes(card); return; }
    // docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md: while the board can't be
    // reached, the notes' last answer on this device shows under its copy line, or with none the landing for why.
    const url = B.site.url(KEPT.notes.opened + encodeURIComponent(key));
    // The copy is read at the first failure and may never answer: the landing shows until it does, but for that failure,
    // which leaves the copy the time to the next try.
    let copy;
    let reading = null;
    let settled = false;
    let why = null;
    const draw = () => {
      // Notes the sync has brought meanwhile are newer than the copy, and already drawn (repaintNotes).
      if (n !== opened || settled || state.notesCache.has(key)) return;
      if (copy) paintNotes(key, copy.body.markdown, copy.body.ref, copyNote('the notes', copy.savedAt));
      else body.innerHTML = downLanding(why);
    };
    const waiting = (down) => {
      why = down;
      if (reading) { draw(); return; }
      reading = pageCopy.read(url).then((c) => { copy = c; draw(); });
    };
    try {
      const r = await fetchJSON(url, { sleep: B.sleep, onWait: (ms, down) => { waiting(down); } });
      if (!r.ok) throw new Error(r.body.error || `notes ${r.status}`);
      settled = true;
      pageCopy.save(url, r.body);
      // Notes the sync has brought meanwhile are no older, and already drawn (repaintNotes).
      if (n === opened && !state.notesCache.has(key)) paintNotes(r.body.key ?? key, r.body.markdown, r.body.ref);
    } catch (e) {
      if (e.down) { waiting(e.down); return; }
      settled = true;
      if (n === opened) body.innerHTML = `<p class="muted">Could not load these notes: ${esc(e.message)}</p>`;
    }
  }
  // A notes link (router.js 'notes'), whatever way it was reached: its task's card opens with its notes over it. A link
  // that names no task shows the board. → true once done; false while the board loads, when the shell asks again
  // (shell.js askPane).
  function focusNotes(key) {
    if (!key) return true;
    B.focusCard(key);
    if (!state.board) return false;
    openNotes(`?item=${encodeURIComponent(BoardUI.record(state.board.moved, key) || key)}`);
    return true;
  }
  // While the pane shows (BoardUI.paneShows), a card the owner opens opens its notes, unless the owner has a sheet open.
  function followCardNotes(key) {
    if (!BoardUI.paneShows() || BoardUI.anchored()) return;
    openNotes(`?item=${encodeURIComponent(key)}`, { auto: true });
  }
  // A card the owner collapses closes its notes if they opened by themselves and nothing is stacked on them.
  function leaveCardNotes(key) {
    if (sheet.open && autoNotes && notesKey === key && BoardUI.isTopSheet(sheet)) closeAll();
  }
  // The open sheet's notes again, when the cache holds them changed.
  function repaintNotes(keys) {
    if (sheet.open && notesKey !== null && keys.includes(notesKey) && state.notesCache.has(notesKey)) paintNotes(notesKey, state.notesCache.get(notesKey), refOf(notesKey));
  }

  // After a board lands: the open notes again when a lane their rings draw has changed, and their dot as the card's runs
  // are.
  function refreshNotes() {
    if (!sheet.open || notesKey === null || !flow) return;
    if (state.notesCache.has(notesKey) && BoardUI.ringLanes(drawn.keys, B.links(notesKey)) !== drawn.lanes) repaintNotes([notesKey]);
    flow.live = cardWorks(notesKey);
    drawFlowTools();
  }

  // A card page: the board's route, whose card pages open here (router.js isCardPage); the card a page belongs to, a
  // prototype's by its question's round or topic, or as a shown one by its page, a visual's by the card id in its path
  // (thread-posts.mjs addVisual).
  const here = new Set([decodeURIComponent(new URL(B.site.url(''), location.href).pathname.split('/')[1])]);
  const isCardPage = (href) => AppRouter.isCardPage(AppRouter.viewOf(href, { boards: here }), here);
  // A visual's link as its thread line has it, else undefined.
  const visualAt = (url) => /\/(visuals\/[\w-]+\/[\w-]+\.html)$/.exec(url.pathname)?.[1];
  // The page in the list its pill opens (pagesAt): a visual's link, a prototype's question's id, else its file name.
  const pageHere = (url) => visualAt(url) || url.searchParams.get('q') || url.pathname.split('/').pop();
  // [A prototype's versions work as a visual's do](../../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
  // The pages the pill of the one at url lists (ui-questions.js pagePill), oldest first: every version of a visual, from
  // card's thread as the page holds it, or card's prototype pages.
  const pagesAt = (url, card) => (visualAt(url)
    ? pageVersions(threadPages(state.threadCache.get(card?.key) || [])).get(visualAt(url))?.versions
    : card?.prototypes?.pages) || [];
  function cardOfPage(url) {
    const items = state.board?.items || [];
    const visual = visualAt(url)?.split('/')[1];
    if (visual) return items.find((i) => i.key.split('/').pop() === visual) || null;
    const q = url.searchParams.get('q');
    if (!q) return items.find((i) => i.prototypes?.pages?.some((p) => p.shown && p.url === pageHere(url))) || null;
    const topic = state.board?.owner.find((x) => x.id === q)?.topic;
    return items.find((i) => i.prototypes?.pages?.some((p) => p.q === q) || `item:${i.key}` === topic) || null;
  }
  // What a prototype's header draws of its card.
  const cardSign = (card) => JSON.stringify([card?.ref, card?.prototypes?.pages]);
  function paintPage(title = page.title) {
    page.title = title;
    const url = new URL(page.url);
    const card = cardOfPage(url);
    page.drawn = cardSign(card);
    const pages = pagesAt(url, card);
    const { v, versions } = pageVersions(pages).get(pageHere(url)) ?? { v: 0, versions: [] };
    page.newest = versions.at(-1)?.url;
    foot.hidden = v === versions.length;
    if (!foot.hidden) foot.querySelector('button').textContent = `Earlier version · Open v${versions.length}, the newest →`;
    sheet.querySelector('#readerTitle').textContent = visualAt(url) ? 'visual' : 'prototype';
    sheet.querySelector('.reader-ref').textContent = [card?.ref, refWords(title, B.links(card?.key))].filter(Boolean).join(' · ');
    tools.innerHTML = BoardUI.pagePill(pages, pageHere(url));
    sheet.querySelector('.ps-sheet')?.remove();
    if (page.listed && pages.length) body.insertAdjacentHTML('beforebegin', BoardUI.pageSheet({ ref: card.ref, pages, here: pageHere(url) }));
  }
  // key's thread has changed: a run of its card open in the sheet draws its lines and state again, and a visual takes a
  // new version into its pill and foot, the page itself staying as it is.
  function refreshPage(key) {
    refreshRun([key]);
    if (!page || !visualAt(new URL(page.url)) || cardOfPage(new URL(page.url))?.key !== key) return;
    paintPage();
  }
  // The board or a draft may have changed: each prototype in the sheet, those beneath included, reads it again, and the
  // header of the one on top takes a change to its card's ref or prototype pages.
  function refreshPrototypes() {
    for (const frame of sheet.querySelectorAll('iframe.reader-frame')) /** @type {any} */ (frame).pillBoard?.changed?.();
    if (!page) return;
    const url = new URL(page.url);
    if (!visualAt(url) && page.drawn !== cardSign(cardOfPage(url))) paintPage();
  }
  // href: the page's URL. A page already open stays put. → true, the shell's sign that the board took it (shell.js go).
  // back: as openLog's, its top a preview's own scroll.
  function openPage(href, back = null) {
    const url = new URL(href, location.href).href;
    if (resurface((v) => v.page?.url === url)) return true;
    show('', '');
    framePage(url, back);
    return true;
  }
  const siteHref = (link) => new URL(B.site.url(link), location.href).href;
  // The page at url in the sheet's body, in place of what it holds.
  function framePage(url, back = null) {
    const shown = { url, q: new URL(url).searchParams.get('q'), listed: false, title: '', top: back?.top ?? 0 };
    page = shown;
    sheet.classList.add('reader-page');
    const kept = keptAt(url);
    body.innerHTML = `<iframe class="reader-frame"${kept ? '' : ` src="${esc(url)}"`} title="Card page"></iframe>`;
    const frame = body.querySelector('iframe.reader-frame');
    // On the frame before its page runs, so a prototype's pill is whole in its first paint (prototype-switcher.js).
    /** @type {any} */ (frame).pillBoard = globalThis.BoardUI.pillBoard(B.site, { board: () => state.board, landed: () => state.landed, resolved: B.resolvedOf });
    globalThis.BoardUI.showOnLoad(frame);
    B.on(frame, 'load', () => framedPage(frame, shown));
    if (kept) loadKept(frame, url, kept);
    paintPage();
  }
  // [A device keeps the prototypes of active tasks](../../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
  // The prototype at url as this device keeps it, {topic, pack}, or null for any other page.
  function keptAt(url) {
    const topic = /\/prototype-([^/]+)\.html$/.exec(new URL(url).pathname)?.[1];
    const pack = topic && [...state.kept.prototypes.values()].find((packs) => packs[topic])?.[topic];
    return pack ? { topic, pack } : null;
  }
  // A kept prototype into its frame, which stays as opened whatever the board does after; from the host while what every
  // prototype needs can't be had.
  function loadKept(frame, url, kept) {
    prototypeParts().then((parts) => {
      const { html, page: keptPage } = keptViewer(parts, { ...kept, url, site: siteHref('') });
      frame.keptPage = keptPage;
      frame.srcdoc = html;
    }, () => { frame.src = url; });
  }
  // The preview shown goes back to the scroll it last sent (preview-frame.js), its frame opened anew or hidden since.
  function returnFrame() {
    if (page.top) /** @type {any} */ (body.querySelector('iframe.reader-frame')).contentWindow.postMessage({ kickflip: 'page-return', top: page.top }, '*');
  }
  // Each load of the page: its title in the header, and its links' taps here. A page of another origin is its own, but
  // for a preview of the site's own, in an opaque origin, which sends both (preview-frame.js, previewMessage below).
  function framedPage(frame, shown) {
    let win;
    try { win = frame.contentWindow; if (!win || win.location.href === 'about:blank') return; } catch { return; }
    shown.title = win.document.title || '';
    if (page === shown) paintPage();
    B.on(win.document, 'click', (ev) => {
      if (!plainTap(ev)) return;
      const a = ev.target.closest?.('a[href]');
      if (!a || a.hasAttribute('download') || !['', '_self', '_top', '_parent'].includes(a.target)) return;
      const to = new URL(a.href, win.location.href);
      if (!AppRouter.viewOf(to.href, { boards: here }) || (to.pathname === win.location.pathname && to.search === win.location.search && to.hash)) return;
      ev.preventDefault();
      takeLink(to.href);
    });
  }
  // docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md: a message from the page shown, whatever its
  // origin, since a preview's is opaque. Its title goes in the header; a link it was tapped on opens as framedPage's
  // would, a board page here and any other web page in the frame. A page can send a link it wasn't tapped on, which
  // opens no more than a view of the board.
  function previewMessage(ev) {
    // A page that loads beneath another, as a reopened one does, keeps its title for when it shows.
    const covered = ev.data?.kickflip === 'page' && under.find((v) => v.page && v.body.querySelector('iframe.reader-frame')?.contentWindow === ev.source);
    if (covered) { covered.page.title = String(ev.data.title ?? ''); return; }
    const frame = body.querySelector('iframe.reader-frame');
    if (!page || !frame || ev.source !== frame.contentWindow) return;
    if (ev.data?.kickflip === 'page') { page.title = String(ev.data.title ?? ''); paintPage(); returnFrame(); return; }
    if (ev.data?.kickflip === 'page-scroll') { page.top = Number(ev.data.top) || 0; return; }
    if (ev.data?.kickflip !== 'page-link') return;
    let to;
    try { to = new URL(String(ev.data.href)); } catch { return; }
    if (!['http:', 'https:'].includes(to.protocol)) return;
    if (!AppRouter.viewOf(to.href, { boards: here })) { frame.src = to.href; return; }
    takeLink(to.href);
  }
  B.on(window, 'message', previewMessage);
  // Closes the sheet with every page in it, then opens href through the shell. A question
  // the questions sheet under it shows (a prototype's check) is already open there: the page closes, and that is all.
  function leave(href) {
    const to = new URL(href, location.href).href;
    const view = AppRouter.viewOf(to, { boards: here });
    const shows = view?.kind === 'questions' && view.id && B.questionsSheetShows?.(state.board?.owner.find((q) => q.id === view.id)?.topic ?? view.id);
    if (shows) { close(); return; }
    closeAll();
    if (!AppShell.open(to)) location.assign(to);
  }
  // A link tapped in the sheet: a card page, a log or notes opens over the page shown; a question of this board
  // opens the questions sheet stacked on this one (ui-sheet.js openSheet), which closing returns to; any other link leaves.
  function takeLink(href) {
    if (isCardPage(href)) { openPage(href); return; }
    const view = AppRouter.viewOf(href, { boards: here });
    const file = new URL(href).searchParams.get('file');
    if (view?.kind === 'frame' && here.has(view.route) && view.url.startsWith(`/${encodeURIComponent(view.route)}/log.html?`) && file) { openLog(file); return; }
    if (view?.kind === 'notes' && here.has(view.route) && view.item) { openNotes(`?item=${encodeURIComponent(view.item)}`); return; }
    if (view?.kind === 'questions' && view.id && B.openQuestionsSheet?.(view.id)) return;
    leave(href);
  }
  // The pages' frames go once the sheet has closed, so nothing runs in them unseen.
  function dropPage() {
    dropUnder();
    if (!page) return;
    page = null;
    body.innerHTML = '';
    sheet.querySelector('.ps-sheet')?.remove();
    sheet.classList.remove('reader-page');
  }

  // The tasks whose notes the open sheet holds, those under the page shown included.
  const notesShown = () => (sheet.open ? [...under.map((view) => view.notesKey), notesKey].filter((key) => key !== null) : []);
  // The URLs of the card pages it holds, the same way.
  const pagesShown = () => (sheet.open ? [...under.map((view) => view.page), page].filter(Boolean).map((p) => p.url) : []);
  // ✕, Escape, a swipe, a tap on the dim area: back to the page beneath, and with none the sheet closes.
  function close() {
    if (!sheet.open) return;
    if (under.length) { unstackView(); BoardUI.popPage(sheet); return; }
    closeAll();
  }
  // The sheet closes with every page in it.
  function closeAll() {
    if (!sheet.open) return;
    BoardUI.closeSheet(sheet, B.later, () => { autoNotes = false; dropPage(); });
    opened++;
    stopReading?.();
  }

  // Where a view is read, {following, top, source, lane, from}: whether it follows its end, else its scroll, a framed
  // page's its own; whether Source is on, an Activity's lane and, scrolled up, the oldest step it held, which make it the length
  // top was read at. A view reopened and
  // not drawn since still has the one it came with.
  function readAt({ runView, flow, page, scroll }) {
    if (page) return { top: page.top };
    if (flow.lines === null) return flow.back;
    return { following: flow.following, top: scroll, source: flow.source, lane: runView?.lane, from: flow.following ? undefined : runView?.activity?.[0]?.id };
  }
  // The views the open sheet shows, bottom first: each a card page's URL, a log's file, a run's or a card's notes, with
  // where it is read. A prototype comes back on the design it last showed (BoardUI.questionDrafts), so its URL names none.
  const unnamed = (url) => { const to = new URL(url); if (!to.searchParams.has('variant')) return url; to.searchParams.delete('variant'); return to.href; };
  function save() {
    if (!sheet.open || sheet.classList.contains('closing')) return null;
    const views = [...under, { logFile, runView, flow, notesKey, page, scroll: body.scrollTop }].map((v, i, all) => {
      const back = readAt(v);
      if (v.page) return { page: unnamed(v.page.url), back };
      if (v.logFile) return { log: v.logFile, back };
      if (v.runView) return { run: { key: v.runView.key, run: v.runView.run, section: v.runView.section, view: v.runView.view }, back };
      return { notes: v.notesKey, auto: autoNotes && i === all.length - 1, back };
    });
    return views;
  }
  // A notes view whose card is gone from the board stays out.
  function reopen(views) {
    for (const v of views) {
      if (v.page) openPage(v.page, v.back);
      else if (v.log) openLog(v.log, v.back);
      else if (v.run) openRunNotes(v.run.key, v.run.run, v.run.section, v.run.view, v.back);
      else if (state.board?.items.some((i) => i.key === v.notes)) openNotes(`?item=${encodeURIComponent(v.notes)}`, { auto: v.auto, back: v.back });
    }
  }
  B.keepSheet('reader', sheet, save, reopen);

  B.redraws.notes = repaintNotes;
  B.redraws.runs = refreshRun;
  B.redraws.activity = refreshRun;
  B.redraws.outputs = (keys) => { refreshLog(keys); B.repaintBuild(keys); };
  // The link going or coming back: what the sheet says of a copy's time and of what only the host has.
  const refreshLogs = () => { refreshRun([runView?.key]); refreshLog([ownerOf(logFile)]); };
  // Readies what opening a kept prototype needs beside its own files, so its tap waits for nothing.
  const readyPrototypes = () => { if (B.alive() && state.kept.prototypes.size) prototypeParts().catch(() => {}); };
  Object.assign(B, { logReadBack, refreshLogs, notesShown, pagesShown, readyPrototypes, refreshNotes, refreshPage, refreshPrototypes, focusNotes, openPage, followCardNotes, leaveCardNotes });

  const plainTap = (ev) => !ev.defaultPrevented && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey;
  B.on(B.root, 'click', (ev) => {
    if (!plainTap(ev)) return;
    const a = ev.target.closest('a[href^="log.html?"], a[href^="notes.html?"]');
    if (!a) return;
    ev.preventDefault();
    const href = a.getAttribute('href');
    const search = new URLSearchParams(href.slice(href.indexOf('?')));
    if (href.startsWith('log.html')) openLog(search.get('file'));
    else if (search.has('run')) openRunNotes(a.closest('[data-thread]').dataset.thread, search.get('run'), search.get('section'), search.has('report') ? 'report' : null);
    else openNotes(href.slice(href.indexOf('?')));
  });
  B.on(sheet, 'click', (ev) => {
    if (BoardUI.onBackdrop(ev, sheet)) { close(); return; }
    const act = ev.target.closest('[data-reader]')?.dataset.reader;
    if (act === 'close') close();
    else if (act === 'view') {
      runView.view = ev.target.closest('[data-view]').dataset.view;
      flow.lines = null;
      const run = runOf();
      if (run) paintRun(run);
      if (runView.view !== 'report') follow();
    }
    else if (act === 'lane') {
      runView.lane = ev.target.closest('[data-lane]').dataset.lane;
      flow.lines = null;
      const run = runOf();
      if (run) paintRun(run);
      follow();
    }
    else if (act === 'source') { flow.source = !flow.source; flow.lines = null; if (runView) { const run = runOf(); if (run) paintRun(run); } else paintNotes(notesKey, drawn.md, refOf(notesKey), drawn.note); }
    else if (act === 'folds') toggleFolds(body);
    else if (act === 'end') follow();
    else if (act === 'newest') { framePage(siteHref(page.newest)); return; }
    // A prototype's Round pill opens its card's rounds and versions, and one opens in the pill's place. A visual's versions
    // take each other's place in the sheet, so its ✕ leaves them all.
    const other = ev.target.closest('[data-ps-page]')?.dataset.psPage;
    if (other && visualAt(new URL(page.url))) { framePage(siteHref(other)); return; }
    if (other) { openPage(B.site.url(other)); return; }
    if (page && ev.target.closest('[data-ps-top="pages"]')) { page.listed = !page.listed; paintPage(); return; }
    const a = ev.target.closest('a[href]');
    if (!a || !plainTap(ev) || (a.target && a.target !== '_self')) return;
    ev.preventDefault();
    const href = new URL(a.getAttribute('href'), location.href).href;
    takeLink(href);
  });
  // A prototype's check, or its push sending a picked question on to its card's thread (prototype-switcher.js
  // replaceWith), leaves through the sheet.
  B.on(sheet, 'reader-leave', (ev) => leave(ev.detail));
  // The questions sheet closed over a prototype, where the pick or the note may have changed.
  B.on(sheet, 'sheet-return', refreshPrototypes);
  B.atUnmount(BoardUI.swipeToDismiss(sheet));
  // The view going takes its sheet out of the sheet stack (ui-sheet.js openSheet).
  B.atUnmount(() => sheet.close());
  B.on(sheet, 'cancel', (ev) => { ev.preventDefault(); close(); });
  function scrolled() {
    if (!flow || flow.lines === null) return;
    flow.following = atEnd();
    if (flow.following) flow.unseen = 0;
    drawFlowTools();
    if (logFile) readLogEarlier(); else readEarlier();
  }
  B.on(body, 'scroll', scrolled);
});
