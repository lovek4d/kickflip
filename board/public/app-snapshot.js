// The board view's saved copy: reading it from IndexedDB and saving it there with its change number and every card's
// thread and notes (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md,
// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md, docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md), flashing the lines the catch-up changed, and the sign
// on a card that changed lanes or was updated (docs/adr/2026-11-02-2354-an-updated-card-takes-a-brief-tint.md).
// Needs app-core.js, device-store.js and ui-snapshot.js; app.js paints it.
BoardView.part((B) => {
  const { $$, state } = B;
  const { THINGS, patchedThing, takePatched, takeAnswer, logAsks, logsUrl, takeLogs, outputAbove, dropUnkept, dropOpened, dropPages, keepFiles, copyOf, boardCopy, saveBoard, openedThreads, changedLines, updateSign, SYNC_PARTS, syncUrl, owedParts, withQuestions, device } = BoardUI;
  // The hub serves every site from one origin, so each board keeps its own key in the one store.
  const KEY = B.site.url('');
  const SHAPE = document.documentElement.dataset.shape;

  // The copy this page last read or saved (ui-snapshot.js saveBoard), so a save writes only what changed since.
  let held = null;
  // This board's copy of any shape (ui-snapshot.js boardCopy), of which app.js paintCopy paints another shape's only
  // while the board is out of reach.
  async function readCopy() {
    const copy = await boardCopy(KEY);
    held ??= copy?.held ?? null;
    return copy;
  }
  // The number of the copy saved in this page's shape, or null: known without reading the copy, which may never answer.
  function copyNumber() {
    const saved = B.store.get('copyVersion', null);
    return saved && saved.shape === SHAPE ? saved.version : null;
  }

  // [The saved copy waits for the page's own check](../../docs/adr/2026-12-26-1345-the-saved-copy-waits-for-the-pages-own-check.md)
  // Whether the board on screen holds what its saved copy lacks, and the timer of a save that doesn't wait for the check.
  let owed = false;
  let soon = null;
  // Saves what is owed. app.html's boot reads copyVersion before any script loads, as copyNumber does for a board
  // opened later, so the first board request asks since the copy's number; it names no number when the save failed.
  async function saveCopy() {
    soon?.();
    soon = null;
    if (!owed || state.view !== 'fresh' || !state.board) return;
    owed = false;
    const copy = copyOf(state.board, state.kept, { shape: SHAPE, savedAt: state.board.generatedAt || new Date().toISOString(), owes: state.owes });
    const answered = device.answered(B.route);
    try {
      const stored = await saveBoard(KEY, copy, held, answered);
      device.forget(answered);
      held = stored.held;
      B.store.set('copyVersion', { shape: SHAPE, version: stored.version });
    } catch { B.store.set('copyVersion', null); }
  }
  // A change to the board is saved at the page's next check; a board that loads whole, and the answers that fill it in,
  // after a second.
  const saveCopyLater = () => { owed = true; };
  const saveCopySoon = () => { owed = true; soon ||= B.later(1000, saveCopy); };
  B.tick(saveCopy);
  B.own(device.handsOff(B.route, saveCopyLater));
  // What can't wait for the check: the page going to the background, which iOS may end with no pagehide, or closing,
  // and leaving the board.
  B.on(document, 'visibilitychange', () => { if (document.hidden) saveCopy(); });
  B.on(window, 'pagehide', saveCopy);
  B.atUnmount(saveCopy);

  // [One table says what a device keeps](../../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
  // Each fill running keeps the things patches brought meanwhile, {name, key, thing} in turn, so its answer, which may be
  // older, takes them on too.
  const fills = new Set();
  // A board patch's things into state.kept, before the board they came with draws them, and out of it what the table no
  // longer calls for of the board's tasks.
  function takePatch(patch) {
    B.takeThreads(patch.threads || {});
    for (const name of THINGS) {
      const things = patch[name] || {};
      takePatched(name, state.kept[name], things);
      for (const patched of fills) patched.push(...Object.entries(things).map(([key, thing]) => ({ name, key, thing })));
      B.redraws[name]?.(Object.keys(things));
    }
    dropUnkept(state.kept, state.board.items);
  }
  // Called as a sync answer is asked for: → {take(answer), end()}, take putting the answer's things into state.kept with
  // what a patch, or a thread's own load, has brought since.
  function startFill() {
    const takeThreads = B.threadsFill();
    const patched = [];
    fills.add(patched);
    return {
      take(answer) {
        takeThreads(answer.threads);
        for (const name of THINGS) {
          const keys = Object.keys(answer.threads);
          const things = { ...answer[name] };
          for (const { key, thing } of patched.filter((p) => p.name === name && p.key in answer.threads)) {
            const now = patchedThing(name, things[key], thing);
            if (now === null) delete things[key]; else things[key] = now;
          }
          takeAnswer(state.kept[name], keys, things);
          B.redraws[name]?.(keys);
        }
      },
      end: () => fills.delete(patched),
    };
  }
  // After a load reached the board: the copies of things once opened that the table no longer calls for go.
  const cleanUp = () => {
    if (state.view !== 'fresh') return;
    dropOpened(KEY, state.board.items, B.notesShown());
    dropPages(KEY, state.board.items, B.pagesShown());
  };
  // After the sync that follows such a load: the visuals and pictures the table calls for, by the threads, which must all
  // be here.
  const keepShownFiles = () => {
    if (state.view === 'fresh' && !state.owes.length && B.alive()) keepFiles(KEY, state.board.items, state.threadCache, B.pagesShown());
  };

  // docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
  // After a board lands: the parts it still owes (state.owes, ui-snapshot.js owedParts), one answer at a time, each taken
  // whole into the caches. whole: a whole board just landed, so every part is owed and an answer still out, asked before
  // it, is dropped and asked again. A part whose answer fails stays owed until the next load. → a promise of the fill
  // running, for a caller that finds one too.
  let landed = 0;
  let filling = null;
  function fillBoard({ whole = false } = {}) {
    if (whole) { landed++; state.owes = SYNC_PARTS; }
    filling ||= fill().catch(() => {}).finally(() => { filling = null; });
    return filling;
  }
  async function fill() {
    // The parts this fill took: a card the page still holds that an answer lacks, gone from the server's board since,
    // leaves its part owed, which the next load's patch settles.
    const taken = new Set();
    while (state.view === 'fresh' && !state.oldCopy && B.alive()) {
      state.owes = owedParts(state.board, state.threadCache, state.owes);
      const part = state.owes.find((p) => !taken.has(p));
      if (!part) return;
      const asked = landed;
      const filled = startFill();
      try {
        const r = await fetch(B.site.url(syncUrl(part)), { cache: 'no-store' });
        if (!r.ok) return;
        const answer = await r.json();
        if (!B.alive()) return;
        if (asked !== landed) { taken.clear(); continue; }
        taken.add(part);
        filled.take(answer);
        state.board = withQuestions(state.board, answer.questions);
        state.owes = state.owes.filter((p) => p !== part);
        B.questionsFilled();
        B.refreshPrototypes();
        saveCopySoon();
      } finally { filled.end(); }
    }
  }

  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  // Asks for what the logs of the board's tasks gained since this page's copy (ui-live-logs.js): once a load and the sync
  // after it are over, and as the board says one grew. One read runs at a time, another after it for a word that came
  // meanwhile. A hidden page asks nothing, as it loads the board when it shows again. → a promise of the read's end
  let asking = null;
  let askAgain = false;
  function askLogs() {
    if (document.hidden) return Promise.resolve();
    if (asking) { askAgain = true; return asking; }
    asking = readLogs().catch(() => {}).finally(() => {
      asking = null;
      if (askAgain && B.alive()) { askAgain = false; askLogs(); }
    });
    return asking;
  }
  async function readLogs() {
    if (state.view !== 'fresh' || !state.landed) return;
    for (const asks of logAsks(state.board, state.kept)) {
      const r = await fetch(B.site.url(logsUrl(asks)), { cache: 'no-store' });
      const answer = r.ok ? await r.json() : null;
      if (!answer || !B.alive()) return;
      const brought = takeLogs(state.kept, asks, answer, { readBack: B.logReadBack });
      // A task may have closed meanwhile.
      dropUnkept(state.kept, state.board.items);
      for (const [name, keys] of Object.entries(brought)) if (keys.length) { saveCopyLater(); B.redraws[name](keys); }
    }
  }

  // Reads what came before the part of an output the page holds, a task's or main's build's, or log's, one of its
  // scripts', and puts it above. → whether it came; rejects with the host out of reach
  async function outputBefore(key, log = null) {
    const heldOf = () => { const outputs = state.kept.outputs.get(key); return log === null ? outputs?.build : outputs?.scripts?.[log]; };
    const from = heldOf().start;
    const what = log === null ? `api/try/log?key=${encodeURIComponent(key)}` : `api/log?file=${encodeURIComponent(log)}`;
    const r = await fetch(B.site.url(`${what}&before=${from}`), { cache: 'no-store' });
    if (!r.ok) throw new Error(`log ${r.status}`);
    const longer = outputAbove(heldOf(), from, await r.json());
    if (!longer) return false;
    const outputs = state.kept.outputs.get(key);
    state.kept.outputs.set(key, log === null ? { ...outputs, build: longer } : { ...outputs, scripts: { ...outputs.scripts, [log]: longer } });
    return true;
  }

  // The thread of a task off the board, an archived one, kept as it was last opened here.
  function keepOpened(key, msgs) {
    const card = [...state.archived.cards, ...state.archived.linked, ...state.found.cards].find((c) => c.key === key);
    if (card && !state.board.items.some((i) => i.key === key)) openedThreads.save(KEY, SHAPE, card, msgs);
  }
  const openedCopy = (key) => openedThreads.read(KEY, SHAPE, key);

  // view is null until a board paints, then 'fresh'; a guarded paint that failed sets it back to null.
  function setView(view) {
    state.view = view;
    if (view) B.root.dataset.board = view; else delete B.root.dataset.board;
  }

  // The lines a fresh board can change: each lane count and thread message. A card shows its own sign below.
  function lines() {
    const out = new Map();
    for (const count of $$('.lane[data-lane] > summary .count')) out.set(`lane:${count.closest('.lane').dataset.lane}`, count);
    for (const msgs of $$('[data-thread] > .msgs')) [...msgs.children].forEach((m, i) => out.set(`thread:${msgs.parentElement.dataset.thread}|${i}`, m));
    return out;
  }
  const texts = (els) => Object.fromEntries([...els].map(([id, el]) => [id, el.textContent.replace(/\s+/g, ' ').trim()]));
  let before = null;
  // The one highlight: every changed line, moved card and updated card takes the full tint of base.css .tint, and a
  // message gone to from a quote takes cls, its own flash (app-quotes.js). Re-adding the class after a layout read
  // restarts the animation, from the delay's point.
  function highlight(el, elapsed = 0, cls = 'tint') {
    el.classList.remove(cls);
    el.style.setProperty('--sign-delay', `-${elapsed}ms`);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  const holdForFlash = () => { before = texts(lines()); };
  function flashChanged() {
    if (!before || state.view !== 'fresh') return;
    const els = lines();
    const after = texts(els);
    for (const id of changedLines(before, after)) {
      highlight(els.get(id));
      before[id] = after[id];
    }
  }
  const endFlash = () => { before = null; };

  // Since the page last drew it, a last visit's board included, a card that changed lanes, a work card that joins Todo
  // at the bottom, or any other card whose updateSign changed takes the same tint: a New card tints as it is
  // ingested and leaves the New strip for Todo. It does not show for a change the owner sent from this page:
  // sentHere(key, send) holds the card's next change unsigned until the first board load started after send settles.
  let drawn = new Map();
  const ownChanges = new Map();
  async function sentHere(key, send) {
    ownChanges.set(key, Infinity);
    try { return await send(); } finally { ownChanges.set(key, B.boardLoad || 0); }
  }
  // The tint's base.css animation length. A lane repaint resets a card's classes, so a tint still running is put back
  // as far into its animation as it was.
  const TINT_MS = 2400;
  const running = new Map();
  function signCards(load = null) {
    const now = Date.now();
    for (const it of state.board.items) {
      const was = drawn.get(it.key);
      const arrived = !was && drawn.size > 0 && it.lane === 'todo' && it.kind === 'work' && (!it.fromAsk || it.phase === 'triaging');
      const moved = was ? was.lane !== it.lane : arrived;
      const updated = Boolean(was) && was.sign !== updateSign(it);
      const own = ownChanges.get(it.key);
      if (own !== undefined) { if (moved || updated || (load !== null && load > own)) ownChanges.delete(it.key); continue; }
      if ((moved || updated) && state.view === 'fresh') running.set(it.key, now);
    }
    drawn = new Map(state.board.items.map((i) => [i.key, { lane: i.lane, sign: updateSign(i) }]));
    for (const [key, at] of running) {
      const card = now - at < TINT_MS && B.root.querySelector(`details.item[data-key="${CSS.escape(key)}"]`);
      if (!card) { running.delete(key); continue; }
      highlight(card, now - at);
    }
  }

  Object.assign(B, { readCopy, copyNumber, saveCopySoon, saveCopyLater, takePatch, cleanUp, keepShownFiles, fillBoard, askLogs, outputBefore, keepOpened, openedCopy, setView, holdForFlash, flashChanged, endFlash, highlight, sentHere, signCards });
});
