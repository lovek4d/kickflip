// The board this device last held, saved in IndexedDB with its change number and what its tasks bring beside it (ui-enums.js
// KEPT), which the board page paints live on open and catches up from
// (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md, docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md,
// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md).
// Needs ui.js and ui-enums.js.
(function () {
  const { KEEPS, KEPT, TASK_KEPT, FILES_KEPT, keeps } = globalThis.BoardUI;
  // [One table says what a device keeps](../../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
  // kept, on the page and here: {<row>: Map of a task's key → its thing}, a row for each of TASK_KEPT, as threads maps
  // keys to messages and notes to markdown. from holds the same as plain objects, a saved copy or nothing.
  const keptMaps = (from = {}) => Object.fromEntries(TASK_KEPT.map((name) => [name, new Map(Object.entries(from[name] || {}))]));
  // The rows a patch sends whole; a thread's lines are ui-patch.js threadPatch's.
  const WHOLE = TASK_KEPT.filter((name) => KEPT[name].sent !== 'lines');
  // A patch's things of a row sent whole into its map: null for a task that has none now.
  function takeWhole(map, things) {
    for (const [key, thing] of Object.entries(things)) if (thing === null) map.delete(key); else map.set(key, thing);
  }
  // A sync answer's things of a row, in place of the map's for the tasks keys: a task things lacks has none. things is
  // undefined from a board server still running the code from before the row.
  function takeAnswer(map, keys, things = {}) {
    for (const key of keys) if (key in things) map.set(key, things[key]); else map.delete(key);
  }
  // Drops from kept what the table no longer calls for of the board's items. What the page opened for a task off the
  // board stays while the page does.
  function dropUnkept(kept, items) {
    for (const name of TASK_KEPT) for (const i of items) if (!keeps(name, i)) kept[name].delete(i.key);
  }
  // docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
  // The answers that bring what a whole board leaves out (board/sync.mjs syncAnswer), in the order the page asks for them.
  const SYNC_PARTS = ['open', 'done'];
  const syncUrl = (part) => `api/sync?cards=${part}`;
  // The parts a board still needs: those in owes, and any with a card whose thread threads lacks, since an answer brings
  // every card's of its part.
  const owedParts = (board, threads, owes) => SYNC_PARTS.filter((part) => owes.includes(part) || board.items.some((i) => (i.lane === 'done') === (part === 'done') && !threads.has(i.key)));
  // board with the context and options of its questions that lack them, from a sync answer's questions.
  const withQuestions = (board, questions) => ({ ...board, owner: board.owner.map((q) => (q.options ? q : { ...q, ...questions[q.id] })) });

  // → {shape, savedAt, board, threads, notes, owes}: of each row of kept, what the table calls for of the board's tasks,
  // and owes the parts that hadn't come when it was saved; shape is the number of the saved data's
  // shape (app.html data-shape), which every copy a page saves carries ([A saved copy is keyed on its shape's number](../../docs/adr/2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)).
  const copyOf = (board, kept, { shape, savedAt, owes = [] }) => {
    const tasks = new Map(board.items.map((i) => [i.key, i]));
    return { shape, savedAt, board, ...Object.fromEntries(TASK_KEPT.map((name) => [name, Object.fromEntries([...kept[name]].filter(([key]) => keeps(name, tasks.get(key))))])), owes };
  };
  // What a row's thing reads as in a saved copy, by how it is sent.
  const READS = { lines: Array.isArray, text: (x) => typeof x === 'string', packs: (x) => Boolean(x) && typeof x === 'object' };

  // → {shape, savedAt, board, threads, notes, owes}, or null for anything copyOf didn't write in this shape: the page may read
  // another shape wrong. A copy from before owes reads as owing nothing.
  function readCopy(s, shape) {
    if (!s || s.shape !== shape || !Array.isArray(s.board?.items) || !Number.isInteger(s.board.version) || typeof s.savedAt !== 'string' || !Number.isFinite(Date.parse(s.savedAt))) return null;
    const entries = (v, ok) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([, x]) => ok(x)));
    return { shape, savedAt: s.savedAt, board: s.board, ...Object.fromEntries(TASK_KEPT.map((name) => [name, entries(s[name], READS[KEPT[name].sent])])), owes: s.owes || [] };
  }

  // One transaction on a store of the copies' database: 'boards', each board's copy, or 'pages', a side page's answers
  // (pageCopy). fn(store) → the request whose result it resolves with. Rejects where IndexedDB is missing or refuses.
  // A browser may answer an open with no event at all, so this may never settle and nothing drawn from the network waits
  // for it ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)).
  function copyStore(name, mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('kickflip-boards', 2);
      open.onupgradeneeded = () => { for (const s of ['boards', 'pages']) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(name, mode);
        const req = fn(tx.objectStore(name));
        tx.oncomplete = () => { db.close(); resolve(req.result); };
        tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  // The last answer from each URL a task's notes (app-reader.js) and Settings read, for showing while the board can't be reached
  // (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). read(url) → {savedAt, body} or null.
  const pageCopy = {
    save: (url, body) => copyStore('pages', 'readwrite', (store) => store.put({ savedAt: new Date().toISOString(), body }, url)).catch(() => {}),
    read: (url) => copyStore('pages', 'readonly', (store) => store.get(url)).then((c) => (typeof c?.savedAt === 'string' ? c : null), () => null),
    // A copy of one answer, {shape, data}: what the hub page, its settings (HubKit.live) and Board settings
    // (settings-answers.js) read and save. An answer the hub stamped lower than the copy of this shape is older
    // (hub/views.mjs nextStamp) and leaves it; read and written in one transaction, so two saves can't cross.
    saveAnswer: (url, shape, data) => copyStore('pages', 'readwrite', (store) => {
      const was = store.get(url);
      was.onsuccess = () => {
        const copy = was.result?.body;
        if (copy?.shape === shape && data.stamp < copy.data?.stamp) return;
        store.put({ savedAt: new Date().toISOString(), body: { shape, data } }, url);
      };
      return was;
    }).catch(() => {}),
    // Saves each of urls' answer, from get(url) as syncCopy takes it, where the copy is missing or of another shape, so
    // the page opens drawn after an update that changes the shape (shell.js). A failed answer leaves its copy as it was.
    async refill(urls, shape, get) {
      for (const url of urls) {
        if ((await pageCopy.read(url))?.body?.shape === shape) continue;
        let data;
        try { data = await get(url); } catch { continue; }
        await pageCopy.saveAnswer(url, shape, data);
      }
    },
  };

  // The clean-up after a sync of the board at key, the board view's site URL: of the answers opening a task's thing saved
  // in 'pages' (KEPT's opened), deletes each the table doesn't call for of the board's items now, but for the tasks in
  // shown, whose sheet is still open. Every other page's copy there stays.
  const dropOpened = (key, items, shown = []) => {
    const tasks = new Map(items.map((i) => [i.key, i]));
    const rows = TASK_KEPT.filter((name) => KEPT[name].opened).map((name) => ({ name, start: key + KEPT[name].opened }));
    return copyStore('pages', 'readwrite', (store) => {
      const urls = store.getAllKeys();
      urls.onsuccess = () => {
        for (const url of urls.result) {
          const row = rows.find(({ start }) => url.startsWith(start));
          const task = row && decodeURIComponent(url.slice(row.start.length));
          if (row && !shown.includes(task) && !keeps(row.name, tasks.get(task))) store.delete(url);
        }
      };
      return urls;
    }).catch(() => {});
  };

  // [A device keeps the prototypes of active tasks](../../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
  // Deletes each page the service worker saved as it opened (hub/sw.js CACHE) that drops(url) is true for.
  async function dropSaved(drops) {
    const cache = await globalThis.caches?.open('hub-app');
    for (const { url } of (await cache?.keys()) || []) if (drops(new URL(url))) await cache.delete(url);
  }
  // The same clean-up of the worker's copies: a prototype's page goes once its task isn't in the active lanes, but for
  // those in shown, the URLs an open sheet shows. keepFiles cleans up the visuals'.
  const dropPages = (key, items, shown = []) => {
    const pages = new Set(items.filter(KEEPS.activeLanes).filter((i) => i.prototypes).flatMap((i) => i.prototypes.pages.map((p) => new URL(p.url, key).pathname)));
    return dropSaved((url) => {
      if (!url.href.startsWith(key) || shown.includes(url.href)) return false;
      return /^prototype-[^/]+\.html$/.test(url.pathname.slice(new URL(key).pathname.length)) && !pages.has(url.pathname);
    }).catch(() => {});
  };

  // [A device keeps the visuals and pictures of active tasks](../../docs/adr/2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md)
  // The files of each of KEPT's rows of files that a thread line names, by URL under the board: a message's pictures are
  // its own and those of each reply to it, or to each answer of a folded submit (thread.mjs foldSubmits).
  const NAMED = {
    visuals: (m) => (m.kind === 'visual' ? [m.link] : []),
    pictures: (m) => [m, ...(m.answers || [m]).flatMap((a) => a.replies || [])].flatMap((said) => globalThis.BoardUI.pictureUrls(said.files)),
  };
  // The URLs of the files the table calls for of the board at key's items, each row's in turn.
  const filesOf = (key, items, threads) => new Set(FILES_KEPT.flatMap((name) => items.filter((i) => keeps(name, i))
    .flatMap((i) => (threads.get(i.key) || []).flatMap(NAMED[name])).map((url) => new URL(url, key).href).filter((url) => url.startsWith(key + KEPT[name].at))));
  // What the files leave free of the browser's storage, for the boards' own copies.
  const FILES_LEAVE = 50 * 1024 * 1024;
  const FILE_WAIT_MS = 120_000;
  // The files not asked for again while the page lives: one the browser refused to save, the board doesn't have or that
  // took too long, so no sync downloads it anew.
  const passed = new Set();
  // Makes the worker's copies of the files of the board at key those the table calls for: deletes the rest, but for those
  // in shown, then fetches each it lacks, one at a time. It stops where the host can't be reached or the browser has
  // little room, and once a newer call for the board waits; the next sync goes on from there.
  async function matchFiles(key, items, threads, shown, newer) {
    const cache = await globalThis.caches?.open('hub-app');
    if (!cache) return;
    const wanted = filesOf(key, items, threads);
    for (const { url } of await cache.keys()) {
      if (wanted.delete(url) || shown.includes(url) || !FILES_KEPT.some((name) => url.startsWith(key + KEPT[name].at))) continue;
      await cache.delete(url);
    }
    for (const url of wanted) {
      if (passed.has(url)) continue;
      const { quota, usage } = await globalThis.navigator.storage?.estimate?.() ?? {};
      if (newer() || quota - usage < FILES_LEAVE) return;
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(FILE_WAIT_MS), priority: 'low' });
        if (r.status >= 500) return;
        if (r.ok) await cache.put(url, r); else passed.add(url);
      } catch (e) {
        if (!['QuotaExceededError', 'TimeoutError'].includes(e.name)) return;
        passed.add(url);
      }
    }
  }
  // Every board's files take one turn, so the device loads one file at a time.
  let filesTurn = Promise.resolve();
  const filesAsked = new Map();
  // threads: the board's, all of them here. → a promise of the turn's end
  function keepFiles(key, items, threads, shown = []) {
    const ask = {};
    filesAsked.set(key, ask);
    const newer = () => filesAsked.get(key) !== ask;
    filesTurn = filesTurn.then(() => (newer() ? undefined : matchFiles(key, items, threads, shown, newer))).catch(() => {});
    return filesTurn;
  }
  // Everything saved here of a site the hub no longer lists, one closed or removed. routes: those it lists.
  async function dropGone(routes) {
    const gone = (url) => {
      const route = decodeURIComponent(new URL(url, location.href).pathname.split('/')[1]);
      return route !== '' && route !== '_hub' && !routes.has(route);
    };
    for (const name of ['boards', 'pages']) {
      await copyStore(name, 'readwrite', (store) => {
        const urls = store.getAllKeys();
        urls.onsuccess = () => { for (const url of urls.result) if (gone(url)) store.delete(url); };
        return urls;
      }).catch(() => {});
    }
    await dropSaved((url) => /^\/[^/]+\//.test(url.pathname) && gone(url.href)).catch(() => {});
  }

  // The copy of the board at key, the board view's site URL, whatever its shape. → readCopy's answer
  const boardCopy = (key) => copyStore('boards', 'readonly', (store) => store.get(key)).then((s) => readCopy(s, s?.shape), () => null);

  // Catches the saved copy of the board at key up to the hub's board with no page on it (shell.js keepFresh;
  // docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md): by the changes since the copy's
  // number when it was saved in shape, else whole, then the parts it owes. get(url) → the answer's JSON, rejecting on a
  // failed one. → the saved board's number, or null when the copy was replaced meanwhile, which the board's own page saved
  // and so is no older.
  async function syncCopy(key, shape, get) {
    const read = () => copyStore('boards', 'readonly', (store) => store.get(key));
    const was = await read();
    const copy = readCopy(was, shape);
    const answer = await get(`${key}api/board${copy ? `?since=${copy.board.version}` : ''}`);
    const patched = copy && answer.since !== undefined;
    const kept = keptMaps(patched ? copy : {});
    let board = patched ? globalThis.BoardUI.applyPatch(copy.board, answer) : answer;
    if (patched) {
      const patch = globalThis.BoardUI.threadPatch(kept.threads, answer.threads || {});
      for (const [k, msgs] of patch.set) kept.threads.set(k, msgs);
      for (const k of patch.stale) kept.threads.set(k, await get(`${key}api/thread?key=${encodeURIComponent(k)}`));
      for (const name of WHOLE) takeWhole(kept[name], answer[name] || {});
    }
    for (const part of patched ? owedParts(board, kept.threads, copy.owes) : SYNC_PARTS) {
      const rest = await get(key + syncUrl(part));
      for (const name of TASK_KEPT) takeAnswer(kept[name], Object.keys(rest.threads), rest[name]);
      board = withQuestions(board, rest.questions);
    }
    const now = await read();
    if (now?.savedAt !== was?.savedAt || now?.shape !== was?.shape) return null;
    await copyStore('boards', 'readwrite', (store) => store.put(copyOf(board, kept, { shape, savedAt: board.generatedAt }), key));
    await dropOpened(key, board.items);
    await dropPages(key, board.items);
    // Not waited for: the next board's copy needn't wait for this one's files.
    keepFiles(key, board.items, kept.threads);
    return board.version;
  }

  // The board's items as this browser's outbox has them drawn
  // (docs/adr/2026-11-17-1335-a-sending-card-button-spins-and-the-lane-waits-for-the-board.md): a card with a tap in the
  // outbox, on its way or retrying, carries its tapped buttons as sending, a list of acts ('finish', 'build',
  // 'merge', 'ready', 'hold', 'resume', 'reopen', 'cancel', 'bump', 'bell', and each request's flag from ui-requests.js REQUESTS),
  // which draws each of those buttons disabled (ui.js SENDING; its thread line carries the spinner,
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md), and drops the Action needed a tapped button resolves,
  // keeping it as resolved for the card's top-right glyph, which stays drawn, disabled (ui-cards.js ownerNext). Its lane,
  // phase and order stay as the board has them until the board answers. A Merge also reads merging (ui-cards.js mergeButton).
  // A condition put on or cleared is Block's or Unblock's tap, from its Blocked by chip too; a blocker's is no button's.
  const TAP_ACTS = { 'card-done': () => 'finish', 'card-merge': () => 'merge', 'card-ready': () => 'ready', 'card-hold': (m) => (m.fields.hold ? 'hold' : 'resume'), 'card-reopen': () => 'reopen',
    'card-block': (m) => (m.fields.until === undefined ? null : m.fields.on ? 'hold' : 'resume'),
    'card-cancel': () => 'cancel', 'card-bump': () => 'bump', 'card-unbump': () => 'bump', 'card-bell': () => 'bell',
    ...Object.fromEntries(globalThis.BoardUI.REQUESTS.map((r) => [r.event, () => r.flag])) };
  const tapAct = (m) => (m.intent === 'build' ? 'build' : TAP_ACTS[m.kind]?.(m));
  const tapped = (items, outbox) => {
    const sending = new Map();
    // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag's pick or × (card-tag) disables nothing; its card
    // draws with the tag put on or taken off at once.
    const picks = new Map();
    // An extra reviewer's pick or × (card-reviewer) draws the same way.
    const reviewing = new Map();
    // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: a link's pick or × (card-relate)
    // disables nothing either; both cards draw with the link made or gone at once, as a link shows on both.
    const relinks = new Map();
    const relink = (key, other, on) => relinks.set(key, [...(relinks.get(key) || []), { other, on }]);
    // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker's pick or × (card-block)
    // disables nothing either, a condition's only Block or Unblock (TAP_ACTS); its card's Blocked by row and the blocker's Blocks row draw it put on or
    // taken off at once, and its footer as the board answers.
    const reblocks = new Map();
    const reblocking = new Map();
    // A bell put on (card-bell) draws lit at once; one taken off stays as the board has it until the board answers.
    const bells = new Set();
    for (const m of outbox) {
      // One the owner can still take back (app-outbox.js), one the board refused and one being taken back leave their card
      // as the board has it. One that retries stays drawn.
      if (m.heldUntil || m.refused || m.back) continue;
      const key = m.key ?? m.fields?.key;
      if (m.kind === 'card-tag') picks.set(key, [...(picks.get(key) || []), m.fields]);
      if (m.kind === 'card-reviewer') reviewing.set(key, [...(reviewing.get(key) || []), m.fields]);
      if (m.kind === 'card-bell' && m.fields.on) bells.add(key);
      if (m.kind === 'card-block') {
        reblocks.set(key, [...(reblocks.get(key) || []), m.fields]);
        const { dep, on } = m.fields;
        if (dep) reblocking.set(dep, [...(reblocking.get(dep) || []), { other: key, on }]);
      }
      if (m.kind === 'card-relate') {
        relink(key, m.fields.other, m.fields.on);
        relink(m.fields.other, key, m.fields.on);
      }
      const act = tapAct(m);
      if (!act) continue;
      sending.set(key, [...new Set([...(sending.get(key) || []), act])]);
    }
    if (!sending.size && !picks.size && !reviewing.size && !relinks.size && !reblocks.size) return items;
    const { BUTTON, resolvedByOf } = globalThis.BoardUI;
    const resolves = { finish: BUTTON.done, build: BUTTON.implement, merge: BUTTON.merge, ready: BUTTON.github };
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const picked = (tags, { tag, on }) => (on ? (tags.some((t) => same(t, tag)) ? tags : [...tags, tag]) : tags.filter((t) => !same(t, tag)));
    const reviewed = (extras, { reviewer, name, on }) => [...extras.filter((r) => r.id !== reviewer), ...(on ? [{ id: reviewer, name }] : [])];
    const byKey = new Map(items.map((i) => [i.key, i]));
    const linked = (related, { other, on }) => {
      const kept = related.filter((l) => l.key !== other);
      const card = byKey.get(other);
      return on && card ? [...kept, { key: other, ref: card.ref, lane: card.lane }] : kept;
    };
    // A picked blocker as the Blocked by row draws it: a PR or another board's task as the board's check named and linked
    // it (app-cards.js pickHit), else a card, with its lane when it is among items.
    const blockerOf = ({ dep, ref, url }) => {
      if (url !== undefined) return { key: dep, ref, url };
      const card = byKey.get(dep);
      return card ? { key: dep, ref: card.ref, lane: card.lane } : { key: dep, ref: dep.slice(dep.indexOf('/') + 1) };
    };
    // A clear that names its condition leaves any other, as the board does (cards.mjs blockItem).
    const cleared = (condition, until) => (until && until !== condition ? condition : null);
    const reblocked = ({ blockers, condition }, pick) => (pick.until !== undefined ? { blockers, condition: pick.on ? pick.until.trim() : cleared(condition, pick.until) }
      : { blockers: [...blockers.filter((b) => b.key !== pick.dep), ...(pick.on ? [blockerOf(pick)] : [])], condition });
    return items.map((it) => {
      const acts = sending.get(it.key);
      const tags = picks.get(it.key)?.reduce(picked, it.tags || []);
      const related = relinks.get(it.key)?.reduce(linked, it.related || []);
      const blocked = reblocks.get(it.key)?.reduce(reblocked, { blockers: it.blockers || [], condition: it.condition ?? null });
      const blocks = reblocking.get(it.key)?.reduce(linked, it.blocks || []);
      const extraReviewers = reviewing.get(it.key)?.reduce(reviewed, it.extraReviewers);
      // An extra taken off leaves the card's reviewers too, as one put on has no PR face to draw until the board answers.
      const reviewers = extraReviewers && it.reviewers.filter((n) => !it.extraReviewers.some((r) => r.name === n) || extraReviewers.some((r) => r.name === n));
      const drawn = { ...(tags ? { tags } : {}), ...(extraReviewers ? { extraReviewers, reviewers } : {}), ...(related ? { related } : {}), ...blocked, ...(blocks ? { blocks } : {}), ...(bells.has(it.key) ? { bell: true } : {}) };
      if (!acts) return Object.keys(drawn).length ? { ...it, ...drawn } : it;
      const clears = acts.some((act) => resolves[act] === resolvedByOf(it.action));
      return { ...it, ...drawn, sending: acts, ...(acts.includes('merge') ? { merging: true } : {}), ...(clears ? { action: null, resolved: it.action } : {}) };
    });
  };

  // The board's items as the answer outbox has them drawn: a card whose open questions all have an answer set in it,
  // on its way or sent, draws as answered, with no open questions and its Questions button not blue, until the
  // board's snapshot shows them answered. A set refused or being taken back puts the card back as the board has it, and a
  // card with a question no set answers is untouched. owner: the board's questions; sets: the answer outbox (ui-questions.js ANSWER_OUTBOX).
  const answered = (items, sets, owner) => {
    const sent = new Set(sets.filter((m) => m.answers && !m.refused && !m.back).flatMap((m) => m.answers.map((a) => a.id)));
    if (!sent.size) return items;
    const { ACTION_KIND } = globalThis.BoardUI;
    return items.map((it) => {
      if (!it.questions?.open) return it;
      const open = owner.filter((q) => q.topic === `item:${it.key}` && q.state === 'open');
      if (!open.length || !open.every((q) => sent.has(q.id))) return it;
      const asking = it.action?.kind === ACTION_KIND.questions || it.action?.kind === ACTION_KIND.pick;
      return { ...it, questions: { ...it.questions, open: 0, answered: it.questions.answered + it.questions.open }, action: asking ? null : it.action };
    });
  };

  // [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
  // The board's items, each with outgoing, where the owner's messages and answers on it are ({state, back?, since?}, drawn
  // by ui-progress-bar.js outgoingWord) while any is on its way or waits on the orchestrator: the one that needs the
  // owner's eye first, in OUTGOING's order. A tap that carries no words counts as neither.
  const OUTGOING = ['refused', 'retrying', 'sending', 'starting', 'waiting', 'working'];
  const saysWords = (m) => Boolean(m.answers || (!m.request && (m.text || m.files?.length || m.uploads || m.fields?.skill)));
  const outgoing = (items, { outbox, sets, threads }) => {
    const first = new Map();
    const put = (key, where) => {
      const was = first.get(key);
      if (!was || OUTGOING.indexOf(where.state) < OUTGOING.indexOf(was.state)) first.set(key, where);
    };
    for (const m of [...outbox, ...sets]) {
      if (!m.key || m.heldUntil || !saysWords(m)) continue;
      const { state, back } = globalThis.BoardUI.stateOf(m);
      put(m.key, { state, ...(back ? { back } : {}) });
    }
    for (const [key, lines] of threads) {
      for (const m of lines) if (m.who === 'love' && !m.request && OUTGOING.includes(m.state)) put(key, { state: m.state, since: m.state === 'working' ? m.since : m.ts });
    }
    return first.size ? items.map((it) => (first.has(it.key) ? { ...it, outgoing: first.get(it.key) } : it)) : items;
  };

  // before and after map a line's id to its text; the ids of the lines that are new or read differently flash once.
  const changedLines = (before, after) => Object.keys(after).filter((id) => globalThis.BoardUI.record(before, id) !== after[id]);

  // What counts as a card's update: a new thread line, a lane, status or Next line change, or a PR or CI change
  // (docs/adr/2026-11-02-2354-an-updated-card-takes-a-brief-tint.md). Two board items read the same exactly when it is unchanged.
  const updateSign = (it) => JSON.stringify([it.threadCount ?? 0, it.lane ?? null, it.builder?.progress ?? null, it.working ?? null, it.keptAt ?? null, it.waitsOn ?? null,
    it.next ?? null, it.ownerNext ?? null, it.ask?.state ?? null, ...(it.prs || []).map((pr) => [pr.state, pr.isDraft, pr.reviewDecision, pr.checks?.state ?? null])]);

  Object.assign(globalThis.BoardUI, { keptMaps, WHOLE, takeWhole, takeAnswer, dropUnkept, dropOpened, dropPages, keepFiles, dropGone, copyOf, readCopy, copyStore, syncCopy, pageCopy, boardCopy, SYNC_PARTS, syncUrl, owedParts, withQuestions, tapped, answered, outgoing, changedLines, updateSign });
})();
