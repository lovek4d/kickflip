// The board this device last held, saved in IndexedDB with its change number and what its tasks bring beside it (ui-enums.js
// KEPT), which the board page paints live on open and catches up from
// (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md, docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md,
// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md).
// Needs ui.js, ui-enums.js and device-store.js, which has the database and what the owner changed here; the outbox's
// drawing, tapped, needs ui-order.js and app-sends.js too, and a board's sync ui-live-logs.js and draft-sends.js.
(function () {
  const { KEEPS, KEPT, SYNCED, TASK_KEPT, FILES_KEPT, keeps, tapOf, undone } = globalThis.BoardUI;
  // [One table says what a device keeps](../../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
  // kept, on the page and here: {<row>: Map of a task's key → its thing}, a row for each of TASK_KEPT, as threads maps
  // keys to messages and notes to markdown. from holds the same as plain objects, a saved copy or nothing.
  const keptMaps = (from = {}) => Object.fromEntries(TASK_KEPT.map((name) => [name, new Map(Object.entries(from[name] || {}))]));
  // The synced rows but the threads, whose lines are ui-patch.js threadPatch's.
  const THINGS = SYNCED.filter((name) => KEPT[name].sent !== 'lines');
  // What a patch's thing of a row leaves of the one held: the patch's own, or of a task's runs those held with the ones
  // it brings, null being one that went. null for a task that has none now.
  function patchedThing(name, held, thing) {
    if (thing === null || KEPT[name].sent !== 'runs') return thing;
    const runs = Object.entries({ ...held, ...thing }).filter(([, run]) => run !== null);
    return runs.length ? Object.fromEntries(runs) : null;
  }
  // A patch's things of a row into its map.
  function takePatched(name, map, things) {
    for (const [key, thing] of Object.entries(things)) {
      const now = patchedThing(name, map.get(key), thing);
      if (now === null) map.delete(key); else map.set(key, now);
    }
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
    // An asked row's thing may be longer on the page, in a sheet scrolled up (ui-live-logs.js newestOf).
    const saved = (name, thing) => (KEPT[name].asked ? globalThis.BoardUI.newestOf(name, thing) : thing);
    return { shape, savedAt, board, ...Object.fromEntries(TASK_KEPT.map((name) => [name, Object.fromEntries([...kept[name]].filter(([key]) => keeps(name, tasks.get(key))).map(([key, thing]) => [key, saved(name, thing)]))])), owes };
  };
  // What a row's thing reads as in a saved copy, by how it is sent.
  const readsWhole = (x) => Boolean(x) && typeof x === 'object';
  const READS = { lines: Array.isArray, text: (x) => typeof x === 'string', packs: readsWhole, runs: readsWhole };

  // → {shape, savedAt, board, threads, notes, owes}, or null for anything copyOf didn't write in this shape: the page may read
  // another shape wrong. A copy from before owes reads as owing nothing.
  function readCopy(s, shape) {
    if (!s || s.shape !== shape || !Array.isArray(s.board?.items) || !Number.isInteger(s.board.version) || typeof s.savedAt !== 'string' || !Number.isFinite(Date.parse(s.savedAt))) return null;
    const entries = (v, ok) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([, x]) => ok(x)));
    return { shape, savedAt: s.savedAt, board: s.board, ...Object.fromEntries(TASK_KEPT.map((name) => [name, entries(s[name], READS[KEPT[name].sent] ?? readsWhole)])), owes: s.owes || [] };
  }

  // One transaction on a store this device keeps: 'records', the boards' copies (saveBoard), 'pages', a side page's answers
  // (pageCopy), 'mine', what the owner changed (device-store.js), or, in a database of its own, 'files', the picked files
  // the board doesn't have yet (attach.js); or on several of one database, given as a list.
  // fn(store, …) → the request whose result it resolves with. Rejects where IndexedDB is missing or refuses.
  // A browser may answer an open with no event at all, so this may never settle and nothing drawn from the network waits
  // for it ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)).
  function openFiles() {
    const open = indexedDB.open('kickflip-files', 1);
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('files')) open.result.createObjectStore('files'); };
    return open;
  }
  function copyStore(name, mode, fn) {
    return new Promise((resolve, reject) => {
      const open = name === 'files' ? openFiles() : globalThis.BoardUI.device.open();
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(name, mode);
        const req = fn(...[name].flat().map((s) => tx.objectStore(s)));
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
    // (hub/stamp.mjs nextStamp) and leaves it; read and written in one transaction, so two saves can't cross.
    saveAnswer: (url, shape, data) => copyStore('pages', 'readwrite', (store) => {
      const was = store.get(url);
      was.onsuccess = () => {
        const copy = was.result?.body;
        if (copy?.shape === shape && data.stamp < copy.data?.stamp) return;
        store.put({ savedAt: new Date().toISOString(), body: { shape, data } }, url);
      };
      return was;
    }).catch(() => {}),
    // url's answer, saved for when the host is next out of reach, where the one saved is given in its place. Rejects with
    // none, and with the host's words where it refuses.
    async answer(url, shape) {
      let answer;
      try { answer = await globalThis.BoardUI.fetchJSON(url, { limit: 0 }); } catch (e) {
        const copy = (await pageCopy.read(url))?.body;
        if (copy?.shape !== shape) throw e;
        return copy.data;
      }
      if (!answer.ok) throw new Error(answer.body?.error);
      pageCopy.saveAnswer(url, shape, answer.body);
      return answer.body;
    },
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

  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  // An archived task is no part of a board's copy, so the threads of the last ones opened on the board at key are kept as
  // they were read, the oldest dropped past this many.
  const OPENED_KEPT = 20;
  const openedThreads = {
    save: (key, shape, card, msgs) => copyStore('pages', 'readwrite', (store) => {
      const was = store.get(`${key}opened`);
      was.onsuccess = () => {
        const opened = was.result && was.result.shape === shape ? was.result.opened.filter((t) => t.card.key !== card.key) : [];
        store.put({ shape, opened: [...opened, { card, msgs, at: new Date().toISOString() }].slice(-OPENED_KEPT) }, `${key}opened`);
      };
      return was;
    }).catch(() => {}),
    // → {card, msgs, at} of the task, or null
    read: (key, shape, task) => copyStore('pages', 'readonly', (store) => store.get(`${key}opened`))
      .then((kept) => (kept && kept.shape === shape && kept.opened.find((t) => t.card.key === task)) || null, () => null),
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
  // [A board is renamed with its route](../../docs/adr/2026-12-02-1100-a-board-is-renamed-with-its-route.md)
  // What the owner changed here on a board since renamed, and the files it sends, go under the route it has now, which
  // the hub's redirect of its old one tells. routes: those the hub lists.
  async function followRenames(routes) {
    const { device } = globalThis.BoardUI;
    const rootOf = (route) => new URL(`/${encodeURIComponent(route)}`, location.href).href;
    for (const from of device.routes().filter((route) => !routes.has(route))) {
      const r = await fetch(`${rootOf(from)}/api/drafts`, { cache: 'no-store' }).catch(() => null);
      const to = r?.redirected && decodeURIComponent(new URL(r.url).pathname.split('/')[1]);
      if (!routes.has(to)) continue;
      await moveFiles(rootOf(from), rootOf(to));
      device.rename(from, to);
    }
  }
  const moveFiles = (from, to) => copyStore('files', 'readwrite', (store) => {
    const rows = store.getAll();
    rows.onsuccess = () => {
      for (const row of rows.result.filter((f) => f.site === from)) {
        store.put({ ...row, site: to }, `${to}/${row.upload}`);
        store.delete(`${from}/${row.upload}`);
      }
    };
    return rows;
  }).catch(() => {});
  // Everything saved here of a site the hub no longer lists, one closed or removed, but for what the owner changed there
  // that it hasn't answered for, which waits for it to be back. routes: those the hub lists.
  async function dropGone(routes) {
    const { device, draftSends } = globalThis.BoardUI;
    const routeOf = (url) => decodeURIComponent(new URL(url, location.href).pathname.split('/')[1]);
    const gone = (url) => !['', '_hub', ...routes].includes(routeOf(url));
    draftSends.dropAnswered(gone);
    const waiting = device.routes();
    for (const name of ['records', 'pages', 'files']) {
      const drops = (url) => gone(url) && !(name === 'files' && waiting.includes(routeOf(url)));
      await copyStore(name, 'readwrite', (store) => {
        const urls = store.getAllKeys();
        urls.onsuccess = () => { for (const url of urls.result) if (drops(url)) store.delete(url); };
        return urls;
      }).catch(() => {});
    }
    await dropSaved((url) => /^\/[^/]+\//.test(url.pathname) && gone(url.href)).catch(() => {});
  }

  // [The device saves only what changed](../../docs/adr/2026-12-31-1640-the-device-saves-only-what-changed.md)
  // The copy of the board at key, the board view's site URL, is a head at key, {shape, savedAt, version, owes, order, save},
  // order the cards' keys and save naming the save that wrote it, and a record for each part of the copy at `<key>#<part>`:
  // `board/<field>` for each of the board's fields but its cards and its drafts (device-store.js has those), `items/<task>`
  // for each card, `<row>/<task>` for each thing of TASK_KEPT, and for an asked row `<row>/<task>#<log>` for each log of
  // the task's, its place with it (ui-live-logs.js logsIn). The head and its parts are written, and read, in one transaction.
  const partsOf = ({ board: { items, drafts: _, ...fields }, ...copy }) => new Map([
    ...Object.entries(fields).map(([name, field]) => [`board/${name}`, field]),
    ...items.map((i) => [`items/${i.key}`, i]),
    ...TASK_KEPT.flatMap((name) => Object.entries(copy[name]).flatMap(([key, thing]) => (KEPT[name].asked
      ? globalThis.BoardUI.logsIn(name, thing).map(([log, held]) => [`${name}/${key}#${log}`, held]) : [[`${name}/${key}`, thing]]))),
  ]);
  const isLog = (id) => Boolean(KEPT[id.slice(0, id.indexOf('/'))]?.asked);
  const samePart = (id, was, part) => was === part || (isLog(id) && globalThis.BoardUI.sameLog(was, part));
  const recordsAt = (key) => IDBKeyRange.bound(key, `${key}#\uffff`);

  // Saves copy (copyOf) as the board at key's. held: what this page last read or saved there, {save, parts}, or null. While
  // the stored copy is still that one, only the parts that aren't held's own objects are written, as a patch leaves what
  // it doesn't change the same object, and of the logs only those that hold more (ui-live-logs.js sameLog). Over any other
  // copy every part is written, but one of the same shape that is newer, or as new with nothing owed, is left as it is.
  // answered: the keys of the entries whose answers the copy shows (device-store.js handsOff), deleted with its save.
  // → {held, version}: held for the next save, and the stored copy's number
  async function saveBoard(key, copy, held, answered = []) {
    const parts = partsOf(copy);
    const { version } = copy.board;
    const save = `${Date.now()}-${Math.random()}`;
    let stored = { held: { save, parts }, version };
    await copyStore(['records', 'mine'], 'readwrite', (store, mine) => {
      for (const at of answered) mine.delete(at);
      const was = store.get(key);
      was.onsuccess = () => {
        const head = was.result;
        const before = held && head?.save === held.save ? held.parts : new Map();
        if (!before.size) {
          if (head && head.shape === copy.shape && (head.version > version || (head.version === version && !head.owes.length))) {
            stored = { held, version: head.version };
            return;
          }
          store.delete(recordsAt(key));
        }
        for (const id of before.keys()) if (!parts.has(id)) store.delete(`${key}#${id}`);
        for (const [id, part] of parts) if (!before.has(id) || !samePart(id, before.get(id), part)) store.put(part, `${key}#${id}`);
        store.put({ shape: copy.shape, savedAt: copy.savedAt, version, owes: copy.owes, order: copy.board.items.map((i) => i.key), save }, key);
      };
      return was;
    });
    return stored;
  }

  // The copy of the board at key, whatever its shape. → readCopy's answer and held, for saveBoard, or null
  async function storedCopy(key) {
    // The head comes first, as its key leads its parts'. getAllRecords, where the browser has it, takes Chrome about half
    // the time.
    let keys;
    const found = await copyStore('records', 'readonly', (store) => {
      if (store.getAllRecords) return store.getAllRecords({ query: recordsAt(key) });
      keys = store.getAllKeys(recordsAt(key));
      return store.getAll(recordsAt(key));
    });
    if (!found.length) return null;
    const [[, head], ...records] = keys ? keys.result.map((at, n) => [at, found[n]]) : found.map((r) => [r.key, r.value]);
    const parts = new Map(records.map(([at, thing]) => [at.slice(key.length + 1), thing]));
    const rows = {};
    for (const [id, thing] of parts) {
      const cut = id.indexOf('/');
      const name = id.slice(0, cut);
      const row = rows[name] ||= {};
      const [key, log] = isLog(id) ? id.slice(cut + 1).split('#') : [id.slice(cut + 1)];
      row[key] = log === undefined ? thing : globalThis.BoardUI.withLog(name, row[key], log, thing);
    }
    const { board, items = {}, ...kept } = rows;
    const copy = readCopy({ ...kept, ...head, board: { ...board, items: head.order.map((k) => items[k]) } }, head.shape);
    return copy && { ...copy, held: { save: head.save, parts } };
  }
  const boardCopy = (key) => storedCopy(key).catch(() => null);

  // Catches the saved copy of the board at key up to the hub's board with no page on it (shell.js keepFresh;
  // docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md): by the changes since the copy's
  // number when it was saved in shape, else whole, then the parts it owes. get(url) → the answer's JSON, rejecting on a
  // failed one. → the stored copy's number, which is the board's own page's where that saved one no older meanwhile
  // (saveBoard).
  async function syncCopy(key, shape, get) {
    const was = await storedCopy(key);
    const copy = was?.shape === shape ? was : null;
    const answer = await get(`${key}api/board${copy ? `?since=${copy.board.version}` : ''}`);
    const patched = copy && answer.since !== undefined;
    const kept = keptMaps(patched ? copy : {});
    let board = patched ? globalThis.BoardUI.applyPatch(copy.board, answer) : answer;
    if (patched) {
      const patch = globalThis.BoardUI.threadPatch(kept.threads, answer.threads || {});
      for (const [k, msgs] of patch.set) kept.threads.set(k, msgs);
      for (const k of patch.stale) kept.threads.set(k, await get(`${key}api/thread?key=${encodeURIComponent(k)}`));
      for (const name of THINGS) takePatched(name, kept[name], answer[name] || {});
    }
    for (const part of patched ? owedParts(board, kept.threads, copy.owes) : SYNC_PARTS) {
      const rest = await get(key + syncUrl(part));
      for (const name of SYNCED) takeAnswer(kept[name], Object.keys(rest.threads), rest[name]);
      board = withQuestions(board, rest.questions);
    }
    // A patch with no drafts says none changed since the copy's, which were taken then.
    globalThis.BoardUI.draftSends.take(key.replace(/\/$/, ''), answer.drafts, answer.generatedAt);
    const save = (held) => saveBoard(key, copyOf(board, kept, { shape, savedAt: board.generatedAt }), held);
    const stored = await save(was?.held ?? null);
    if (stored.version !== board.version) return stored.version;
    await dropOpened(key, board.items);
    await dropPages(key, board.items);
    // Neither is waited for: the next board's copy needn't wait for this one's files or logs.
    keepFiles(key, board.items, kept.threads);
    saveLogs(key, { board, kept, get, save }, stored.held);
    return board.version;
  }
  // What the logs of a board just saved gained since, each answer in a save of its own over held, so one that fails or
  // never comes costs the copy nothing else.
  async function saveLogs(key, { board, kept, get, save }, held) {
    const { logAsks, logsUrl, takeLogs } = globalThis.BoardUI;
    try {
      for (const asks of logAsks(board, kept)) {
        takeLogs(kept, asks, await get(key + logsUrl(asks)));
        ({ held } = await save(held));
      }
    } catch { /* the next sync asks from where the copy ends */ }
  }

  // The board's items as this browser's outbox has them drawn
  // ([A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)):
  // a card with a tap in the outbox, on its way or retrying, draws whole as the board will have it, in the place it will
  // have, with
  //   trying     its marks still to be saved, by what each is on ('state', the lane icon, 'prs', 'bump', 'force', 'bell', 'tag <name>',
  //              'reviewer <name>'), each as app-sends.js stateOf has its send, with its words, off for one coming off, and
  //              flips, what a tap on it does where that isn't trying now (ui-progress-bar.js markAttrs)
  //   sending    the tapped buttons' acts ('finish', 'build', 'merge', 'ready', 'hold', 'resume', 'reopen', 'cancel', and each
  //              request's flag from ui-requests.js REQUESTS), which are disabled meanwhile (ui-card-actions.js tapBusy)
  //   refusals   {sendId, words} of each tap the board refused, until its X or another tap of the same part
  // What each tap is called and does is ui-requests.js TAPS'; how a card draws with one is here.

  // The footer of card it with the owner's block and the condition given; what else blocks it stays.
  function blockedAs(it, { ownerBlock, condition }) {
    const was = (it.footer || []).find((e) => e.kind === 'blocked');
    const deps = was?.deps || [];
    const tail = condition ? `${deps.length ? ' and until' : 'blocked until'} ${condition}` : '';
    const blocked = condition === (it.condition ?? null) ? was : (deps.length || tail) && { kind: 'blocked', lead: 'blocked by ', deps, tail };
    return { ownerBlock, condition, blocked: Boolean(ownerBlock || blocked),
      footer: [ownerBlock && { kind: 'owner-block', until: ownerBlock.until }, blocked, ...(it.footer || []).filter((e) => !['owner-block', 'blocked'].includes(e.kind))].filter(Boolean) };
  }
  // A clear that names its condition leaves any other, as the board does (cards.mjs blockItem).
  const cleared = (condition, until) => (until && until !== condition ? condition : null);
  const untilTap = (it, { until, on }) => blockedAs(it, { ownerBlock: it.ownerBlock ?? null, condition: on ? until.trim() : cleared(it.condition, until) });
  // Nothing works on a closed task or waits on anyone (domain.mjs), so it draws no status line, footer word or action.
  const CLOSED = { action: null, next: null, footer: [], ownerBlock: null, blocked: false, bumpable: false, bumpedAt: null, forcedAt: null, forceLine: null, holdable: false, finishable: false, ready: false, staging: false, stalled: null, plannerQueued: false,
    waits: [], working: false, planning: null, landLine: null, verifying: null, rebaseFailed: null, builder: null, refusal: null, landStopped: null, release: null, beside: [], queuePlace: null };
  // What each tap of the task's state, by its act, leaves of card it, as the board will have it. What the page can't know, such as what
  // a Done unblocks elsewhere, comes with the board's answer.
  const TAPPED = {
    finish: (it, m) => ({ ...CLOSED, lane: 'done', phase: (it.prs || []).some((p) => p.status === globalThis.BoardUI.PR_STATE.merged) ? 'merged' : 'closed', laneSince: m.ts, sortAt: m.ts,
      ...(it.questions ? { questions: { ...it.questions, open: 0, answered: 0, replied: 0, state: 'resolved' } } : {}) }),
    // The board places it in In Review by when it was made, which a Done card doesn't carry, so it is last there till then.
    // One nothing was ever built for goes back to Todo.
    reopen: (it, m) => ({ ...(it.unbuilt ? { lane: 'todo', phase: 'discussing', storedPhase: 'discussing' } : { lane: 'review', phase: null }), action: null, next: null, commit: null, bumpable: true, holdable: true, finishable: true, laneSince: m.ts, sortAt: null }),
    build: () => ({ phase: 'staging', storedPhase: 'staging', staging: true, ready: false }),
    cancel: () => ({ phase: 'discussing', storedPhase: 'discussing', staging: false, ready: false, queuePlace: null }),
    hold: (it, m) => (m.fields.until === undefined ? blockedAs(it, { ownerBlock: { until: m.until ?? null }, condition: it.condition ?? null }) : untilTap(it, m.fields)),
    resume: (it, m) => (m.fields.until === undefined ? blockedAs(it, { ownerBlock: null, condition: it.condition ?? null }) : untilTap(it, m.fields)),
    merge: () => ({ merging: true }),
    ready: () => ({}),
  };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  // The fields a send changes of card it, with resolved where they leave it no longer reading Action needed, which the
  // board's count still holds until it answers (ui-cards.js filterCounts).
  const countOut = (it, fields) => {
    const { needsAction } = globalThis.BoardUI;
    return needsAction(it) && !needsAction({ ...it, ...fields }) ? { ...fields, resolved: true } : fields;
  };
  // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
  // Card it as tap m of its state leaves it: the action the tap resolves, and its Next, go at once, a Done clearing any.
  function stateTap(it, m, { act, name }) {
    const { BUTTON, PR_STATE, resolvedByOf, stateOf } = globalThis.BoardUI;
    const resolves = { build: BUTTON.implement, merge: BUTTON.merge, ready: BUTTON.github };
    const clears = act === 'finish' || (Boolean(it.action) && resolves[act] === resolvedByOf(it.action));
    // A Merge and a Ready pulse on the badges of the PRs they are for, everything else on the lane icon.
    const prs = { merge: PR_STATE.open, ready: PR_STATE.draft }[act];
    const at = (it.prs || []).some((p) => p.status === prs) ? 'prs' : 'state';
    // One retrying holds up those after it, so the mark stays its.
    const was = it.trying?.[at];
    const mark = was?.state === 'retrying' ? was : { ...stateOf(m), words: name, ...(at === 'prs' ? { status: prs } : {}) };
    return { ...countOut(it, { ...(clears ? { action: null, next: null } : {}), ...TAPPED[act](it, m) }), trying: { ...it.trying, [at]: mark } };
  }
  // The taps that go on or off, by their flip: what each leaves of card it, on the way it now goes, and its mark: under at,
  // with flips, what a tap on the mark does. One being taken back (back) goes the other way.
  const FLIPS = {
    bump: (it, on, m) => ({ bumpedAt: on ? m.ts : null, at: 'bump', flips: on ? 'Tap to take it off' : 'Tap to bump again' }),
    // What it runs past, or waits for, comes with the board's answer.
    force: (it, on, m) => ({ forcedAt: on ? m.ts : null, forceLine: null, at: 'force', flips: on ? 'Tap to turn it off' : 'Tap to keep it on' }),
    // A reminder's label stays with its bell while that comes off.
    bell: (it, on) => ({ ...(!on ? { bell: false, remindWhen: null } : it.bell || it.remindWhen ? {} : { bell: true }), at: 'bell',
      flips: on ? 'Tap to take it off' : 'Tap to keep notifying', ...(on || it.bell ? {} : { reminder: it.remindWhen }) }),
    // tagsDrawn, reviewersDrawn and extrasDrawn: every one its card draws, those coming off too, in place.
    tag: (it, on, { fields: { tag } }) => {
      const tags = it.tags || [];
      const drawn = it.tagsDrawn ?? tags;
      const has = (list) => list.some((t) => same(t, tag));
      return { tags: !on ? tags.filter((t) => !same(t, tag)) : has(tags) ? tags : [...tags, tag], tagsDrawn: has(drawn) ? drawn : [...drawn, tag], at: `tag ${tag.toLowerCase()}` };
    },
    reviewer: (it, on, { fields: { reviewer: id, name } }) => {
      const put = (list, one, is) => (list.some(is) ? list : [...list, one]);
      const [isId, isName] = [(r) => r.id === id, (n) => n === name];
      const them = { id, name };
      return { extraReviewers: on ? put(it.extraReviewers, them, isId) : it.extraReviewers.filter((r) => !isId(r)), extrasDrawn: put(it.extrasDrawn ?? it.extraReviewers, them, isId),
        reviewers: on ? put(it.reviewers, name, isName) : it.reviewers.filter((n) => !isName(n)), reviewersDrawn: put(it.reviewersDrawn ?? it.reviewers, name, isName),
        at: `reviewer ${name}` };
    },
  };
  // The description of a tap on a mark, the way the mark now goes.
  const flipOf = (m) => tapOf(m.back ? undone(m) : m);
  function flipTap(it, m) {
    const { flip, on, name } = flipOf(m);
    const { at, flips, reminder, ...drawn } = FLIPS[flip](it, on, m);
    // A reviewer added is what an Add reviewer action asked for, so it and its Next go at once.
    const asked = flip === 'reviewer' && on && it.action?.kind === globalThis.BoardUI.ACTION_KIND.reviewer;
    return { ...(asked ? countOut(it, { ...drawn, action: null, next: null }) : drawn), trying: { ...it.trying,[at]: { ...globalThis.BoardUI.stateOf(m), words: name, off: !on, ...(flips ? { flips } : {}), ...(reminder ? { reminder } : {}) } } };
  }

  // What a send is called where it is named on its own (app-banner.js), m an entry of a board's outbox or answer outbox:
  // a tap on a mark as the mark's words have it, one being taken back as what it does.
  const sendWords = (m) => {
    if (m.answers) return m.back ? 'Delete answer' : 'Answer';
    if (m.request) return tapOf(m.request).name;
    const { flip, act, name } = tapOf(m);
    if (flip) return flipOf(m).name;
    if (!m.back) return name;
    return !act && (!m.kind || m.kind === 'ask') ? `Delete ${name.toLowerCase()}` : `Undo ${name}`;
  };

  const tapped = (items, outbox) => {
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
    // What the outbox changes of each card, by its key, in the order sent: each a function of the card, giving the fields it changes.
    const changes = new Map();
    const change = (key, fn) => changes.set(key, [...(changes.get(key) || []), fn]);
    for (const m of outbox) {
      const key = m.key ?? m.fields?.key;
      // One the owner can still take back (app-outbox.js) leaves its card as the board has it.
      if (m.heldUntil) continue;
      const tap = tapOf(m);
      // So does one the board refused, its reason on the card.
      if (m.refused) {
        if (tap.refused) change(key, (it) => ({ refusals: [...(it.refusals || []), { sendId: m.sendId, words: `${tap.refused}: ${m.refused}` }] }));
        continue;
      }
      if (tap.flip) { change(key, (it) => flipTap(it, m)); continue; }
      // And one being taken back.
      if (m.back) continue;
      // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: a link shows on both its cards.
      if (m.kind === 'card-relate') {
        change(key, (it) => ({ related: linked(it.related || [], m.fields) }));
        change(m.fields.other, (it) => ({ related: linked(it.related || [], { other: key, on: m.fields.on }) }));
      }
      // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker shows on its card's Blocked by row
      // and the blocker's Blocks row, and in the footer once the board answers.
      if (m.kind === 'card-block' && m.fields.until === undefined) {
        const { dep, on } = m.fields;
        change(key, (it) => ({ blockers: [...(it.blockers || []).filter((b) => b.key !== dep), ...(on ? [blockerOf(m.fields)] : [])] }));
        change(dep, (it) => ({ blocks: linked(it.blocks || [], { other: key, on }) }));
      }
      if (!tap.act) continue;
      change(key, (it) => ({ sending: [...new Set([...(it.sending || []), tap.act])], ...(TAPPED[tap.act] ? stateTap(it, m, tap) : {}) }));
    }
    if (!changes.size) return items;
    const { rankOf, softBumpsOf, laneOrder } = globalThis.BoardUI;
    const changed = items.map((it) => (changes.get(it.key) || []).reduce((card, fn) => ({ ...card, ...fn(card) }), it));
    // A bump, a block or a Done on one card can give another its soft bump, or take it off.
    const soft = softBumpsOf(changed);
    const keysOf = (bumps) => (bumps || []).map((b) => b.key).sort().join(' ');
    const drawn = changed.map((it) => (keysOf(soft.get(it.key)) === keysOf(it.softBumps) ? it : { ...it, softBumps: soft.get(it.key) }));
    // A card that moves takes the place the board will give it.
    const moved = drawn.some((it, n) => it.lane !== items[n].lane || rankOf(it) !== rankOf(items[n]));
    return moved ? drawn.sort(laneOrder) : drawn;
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
      return { ...it, ...countOut(it, { questions: { ...it.questions, open: 0, answered: it.questions.answered + it.questions.open }, action: asking ? null : it.action }) };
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

  Object.assign(globalThis.BoardUI, { keptMaps, THINGS, patchedThing, takePatched, takeAnswer, dropUnkept, dropOpened, dropPages, keepFiles, followRenames, dropGone, copyOf, readCopy, copyStore, saveBoard, syncCopy, pageCopy, openedThreads, boardCopy, SYNC_PARTS, syncUrl, owedParts, withQuestions, tapped, answered, outgoing, sendWords, changedLines, updateSign });
})();
