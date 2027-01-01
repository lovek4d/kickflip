// [What you change goes straight into the device's copy](../../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
// What the owner changed on this device, each a record written to the device's database as it is made, beside the boards'
// copies (ui-snapshot.js), and drawn over them. By its key:
//   draft|<root>|<id>             a draft (draft-record.js), on the server or not
//   set|<send id>                 a change to a setting on its way (changes.js)
//   send|<list>|<route>|<send id> an entry of a board's LISTS on its way: a message or tap, an answer set, read marks
// The page reads them from memory, and an edit there is written at once, alone in its own transaction, which runs it
// again on what is stored, so two tabs' edits join. An edit never pauses, and nothing drawn from the network waits for
// the database: a browser may answer its open late or never
// ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)).
// With no database, or none within WAIT_MS, the records are in localStorage under the keys from before it (oldAt),
// where an older page left its own: each opening of the database moves what it finds there.
//   BoardUI.device.get(key), all(prefix)   the records, by when they were made
//   edit(key, fn)        fn(record) → the record in its place, or undefined for none; it runs again on the stored one, so
//                        it reads nothing that changes. → whether it changed what this page has
//   list(name, route), saveList(name, route, entries)   one of a board's LISTS
//   onChange(fn)         fn(keys, {tab}) hears the records that changed but for this page's edits, as the database opens
//                        or a board is renamed, or, with tab, as another tab wrote them. → stops it
//   handsOff(route, fn)  while a board's page is up: an entry of its that the board has answered stays stored until the
//                        copy that shows it is saved, so the page ending between the two sends it again rather than show
//                        the board from before it. fn() hears one, which is then in answered(route) → stops it
//   answered(route)      the keys of those, which saveBoard deletes with the copy it writes; forget(keys) once it has
//   routes()             the boards it holds something of
//   rename(from, to)     a board's records, under the route it has now
//   open()               one open of the database, as an IDBOpenDBRequest, for the boards' copies
// Needs ui.js and draft-record.js.
(function () {
  const { draftRecord } = globalThis.BoardUI;
  const NAME = 'kickflip-boards';
  const VERSION = 4;
  const STORES = ['records', 'pages', 'mine'];
  const WAIT_MS = 2000;
  const LISTS = ['outbox', 'answer-sets', 'readMarks'];
  const listAt = (name, route) => `send|${name}|${route}|`;
  const clean = (record) => (record === undefined ? undefined : JSON.parse(JSON.stringify(record)));
  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

  // ---- Before the database ----
  const DRAFTS = 'kickflip.unsaved:', SETTINGS = 'kickflip.change:';
  const OLD_LIST = new RegExp(`^site:(.+):(${LISTS.join('|')})$`);
  const isOld = (at) => at.startsWith(DRAFTS) || at.startsWith(SETTINGS) || OLD_LIST.test(at);
  function oldAt(key) {
    const [kind, ...rest] = key.split('|');
    if (kind === 'draft') return DRAFTS + rest.join('|');
    return kind === 'set' ? SETTINGS + rest[0] : `site:${rest[1]}:${rest[0]}`;
  }
  // A draft kept there before it was a record held its unsent changes alone.
  const asRecord = (m) => (m.unsent ? m : { ...m, unsent: Object.keys(m.draft.times) });
  // The records kept at at, [[key, record]], none for one that doesn't parse.
  function parsed(at, raw) {
    let held;
    try { held = JSON.parse(raw); } catch { return []; }
    if (!held) return [];
    const list = OLD_LIST.exec(at);
    if (list) return held.map((m) => [listAt(list[2], list[1]) + m.sendId, m]);
    return at.startsWith(DRAFTS) ? [[`draft|${held.sendId}`, asRecord(held)]] : [[`set|${held.sendId}`, held]];
  }
  const old = {
    read(at) { try { return localStorage.getItem(at); } catch { return null; } },
    keys() { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(isOld); } catch { return []; } },
  };
  // By key there, what this page last read or wrote, so another tab's write is seen and one the browser refused stays in
  // the page's memory.
  const seen = new Map();
  function look(at) {
    const raw = old.read(at);
    if (raw === (seen.get(at) ?? null)) return;
    seen.set(at, raw);
    for (const key of [...mirror.keys()]) if (oldAt(key) === at) mirror.delete(key);
    for (const [key, record] of parsed(at, raw)) mirror.set(key, record);
  }
  // Brings in what other tabs wrote of the records that start with prefix.
  function lookAt(prefix) {
    const [kind, name, route, rest] = prefix.split('|');
    if (kind === 'send' && rest !== undefined) look(oldAt(prefix));
    else for (const at of new Set([...old.keys(), ...seen.keys()])) look(at);
  }
  function write(key) {
    const at = oldAt(key);
    const [kind, name, route] = key.split('|');
    const value = kind === 'send' ? held(listAt(name, route)) : mirror.get(key);
    try {
      if (value === undefined) localStorage.removeItem(at); else localStorage.setItem(at, JSON.stringify(value));
      seen.set(at, old.read(at));
    } catch { /* storage blocked or full: this page alone keeps it */ }
  }

  // ---- This page's records ----
  const mirror = new Map();
  const listeners = new Set();
  const tell = (keys, how = {}) => { if (keys.length) for (const fn of [...listeners]) fn(keys, how); };
  const held = (prefix) => [...mirror].filter(([key]) => key.startsWith(prefix)).map(([, record]) => record);
  function put(key, record) { if (record === undefined) mirror.delete(key); else mirror.set(key, record); }

  // ---- The database ----
  /** @type {IDBDatabase | null} */
  let db = null;
  // fast: the records are in localStorage, as the database hasn't opened.
  let fast = false;
  // The edits not yet in the database, in order, {key, fn, failed?}, and, while fast, the keys changed since.
  let edits = [];
  const touched = new Set();
  // The entries answered and still stored (handsOff).
  const settled = new Set();
  const channel = globalThis.BroadcastChannel ? new BroadcastChannel('kickflip-mine') : null;

  function open() {
    const asked = indexedDB.open(NAME, VERSION);
    asked.onupgradeneeded = () => {
      const made = asked.result;
      if (made.objectStoreNames.contains('boards')) made.deleteObjectStore('boards');
      for (const name of STORES) if (!made.objectStoreNames.contains(name)) made.createObjectStore(name);
    };
    return asked;
  }
  function connect() {
    let asked;
    try { asked = open(); } catch { useOld(); return; }
    const late = setTimeout(useOld, WAIT_MS);
    asked.onerror = () => { clearTimeout(late); useOld(); };
    asked.onsuccess = () => {
      clearTimeout(late);
      const opened = asked.result;
      // A browser ends a connection it has held long enough, and a newer page's upgrade waits for it to close.
      const lost = () => { if (db === opened) db = null; connect(); };
      opened.onclose = lost;
      opened.onversionchange = () => { opened.close(); lost(); };
      load(opened);
    };
  }
  function useOld() {
    if (fast) return;
    fast = true;
    const before = new Map(mirror);
    for (const at of old.keys()) {
      const raw = old.read(at);
      seen.set(at, raw);
      for (const [key, record] of parsed(at, raw)) mirror.set(key, joinedWith(key, record)(mirror.get(key)));
    }
    for (const { key } of edits) { write(key); touched.add(key); }
    edits = [];
    tell([...mirror.keys()].filter((key) => !same(before.get(key), mirror.get(key))));
  }
  // The edit that puts record with what is stored at key.
  const joinedWith = (key, record) => (was) => {
    if (was === undefined) return record;
    return key.startsWith('draft|') ? draftRecord.joined(was, record) : was;
  };
  // Reads what the database opened holds, and moves into it what localStorage does.
  function load(opened) {
    const tx = opened.transaction('mine', 'readonly');
    const store = tx.objectStore('mine');
    const keys = store.getAllKeys();
    const records = store.getAll();
    tx.oncomplete = () => {
      const before = new Map(mirror);
      if (fast) edits = [...touched].map((key) => { const record = mirror.get(key); return { key, fn: () => record }; });
      touched.clear();
      const left = new Map(old.keys().map((at) => [at, old.read(at)]));
      const moved = [...left].flatMap(([at, raw]) => parsed(at, raw)).map(([key, record]) => ({ key, fn: joinedWith(key, record) }));
      edits = [...moved, ...edits];
      mirror.clear();
      const stored = keys.result.map((key, n) => [key, records.result[n]]).sort(([, a], [, b]) => String(a.ts).localeCompare(String(b.ts)));
      for (const [key, record] of stored) if (!settled.has(key)) mirror.set(key, record);
      for (const { key, fn } of edits) if (!settled.has(key)) put(key, clean(fn(mirror.get(key))));
      fast = false;
      seen.clear();
      db = opened;
      if (edits.length) {
        commit(edits, () => {
          // One an older page wrote to since is moved next time.
          for (const [at, raw] of left) if (old.read(at) === raw) { try { localStorage.removeItem(at); } catch { /* storage blocked here */ } }
        });
      }
      tell([...new Set([...before.keys(), ...mirror.keys()])].filter((key) => !same(before.get(key), mirror.get(key))));
    };
    tx.onabort = useOld;
  }
  // Writes batch, edits still in edits, in one transaction, then runs done. A failed one is tried once more, on a new
  // connection, after which this page alone keeps what it changed, as on a full device.
  function commit(batch, done = () => {}) {
    const opened = db;
    if (!opened) return;
    let tx;
    try { tx = opened.transaction('mine', 'readwrite'); } catch { db = null; connect(); return; }
    const store = tx.objectStore('mine');
    const results = new Map();
    for (const { key, fn } of batch) {
      const was = store.get(key);
      was.onsuccess = () => {
        const now = clean(fn(was.result));
        results.set(key, now);
        if (now === undefined) store.delete(key); else store.put(now, key);
      };
    }
    tx.oncomplete = () => {
      edits = edits.filter((e) => !batch.includes(e));
      const others = [];
      for (const [key, now] of results) {
        if (settled.has(key) || edits.some((e) => e.key === key) || same(mirror.get(key), now)) continue;
        put(key, now);
        others.push(key);
      }
      channel?.postMessage({ keys: [...results.keys()] });
      done();
      tell(others, { tab: true });
    };
    tx.onabort = () => {
      const again = batch.filter((e) => !e.failed);
      edits = edits.filter((e) => !batch.includes(e) || again.includes(e));
      for (const e of again) e.failed = true;
      if (!again.length || db !== opened) return;
      db = null;
      opened.onclose = null;
      opened.close();
      connect();
    };
  }
  channel?.addEventListener('message', ({ data: { keys = [], gone = [] } }) => {
    for (const key of gone) mirror.delete(key);
    if (!db || !keys.length) return;
    const store = db.transaction('mine', 'readonly').objectStore('mine');
    for (const key of keys) {
      const stored = store.get(key);
      stored.onsuccess = () => {
        if (settled.has(key)) return;
        const before = mirror.get(key);
        put(key, edits.filter((e) => e.key === key).reduce((record, { fn }) => clean(fn(record)), stored.result));
        if (!same(before, mirror.get(key))) tell([key], { tab: true });
      };
    }
  });

  // ---- What the page calls ----
  function get(key) {
    if (fast) look(oldAt(key));
    return mirror.get(key);
  }
  function all(prefix) {
    if (fast) lookAt(prefix);
    return held(prefix);
  }
  function edit(key, fn) {
    const was = get(key);
    const next = fn(was);
    if (next === was) return false;
    settled.delete(key);
    put(key, clean(next));
    if (fast) { write(key); touched.add(key); } else {
      const made = { key, fn };
      edits.push(made);
      commit([made]);
    }
    return true;
  }
  const remove = (key) => edit(key, () => undefined);

  // By route, what hears that one of the board's entries was answered.
  const copies = new Map();
  function handsOff(route, fn) {
    copies.set(route, fn);
    return () => { if (copies.get(route) === fn) copies.delete(route); };
  }
  const list = (name, route) => all(listAt(name, route));
  function saveList(name, route, entries) {
    const was = new Map(list(name, route).map((m) => [m.sendId, m]));
    const keyOf = (sendId) => listAt(name, route) + sendId;
    for (const m of entries) {
      const before = was.get(m.sendId);
      was.delete(m.sendId);
      if (!before) edit(keyOf(m.sendId), () => m);
      // One another tab saw answered doesn't come back.
      else if (!same(before, m)) edit(keyOf(m.sendId), (now) => now && m);
    }
    for (const [sendId, m] of was) {
      const key = keyOf(sendId);
      // A refused one is nowhere but here.
      if (fast || m.refused || !copies.has(route)) { remove(key); continue; }
      mirror.delete(key);
      settled.add(key);
      channel?.postMessage({ gone: [key] });
      copies.get(route)();
    }
  }
  function rename(from, to) {
    const names = new Map();
    for (const key of [...mirror.keys()]) {
      const [kind, ...rest] = key.split('|');
      const record = mirror.get(key);
      if (kind === 'send' && rest[1] === from) names.set(key, [listAt(rest[0], to) + rest.slice(2).join('|'), record]);
      if (kind === 'draft' && routeOf(record.root) === from) {
        const root = record.root.replace(/[^/]+$/, encodeURIComponent(to));
        const sendId = `${root}|${record.draft.id}`;
        names.set(key, [`draft|${sendId}`, { ...record, sendId, root }]);
      }
    }
    for (const [key, [now, record]] of names) { edit(now, joinedWith(now, record)); remove(key); }
    tell([...names.values()].map(([key]) => key));
  }
  // The route a record is of, null for one of no board.
  const routeOf = (root) => decodeURIComponent(new URL(root, location.href).pathname.split('/')[1] ?? '');
  const routeAt = (key) => {
    const [kind, , route] = key.split('|');
    return kind === 'send' ? route : kind === 'draft' ? routeOf(mirror.get(key).root) : null;
  };

  let hasDatabase = false;
  try { hasDatabase = Boolean(globalThis.indexedDB); } catch { /* a page kept from storage */ }
  if (hasDatabase) connect(); else useOld();

  globalThis.BoardUI.device = {
    LISTS, get, all, edit, list, saveList, handsOff, rename, open,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    answered: (route) => [...settled].filter((key) => key.split('|')[2] === route),
    forget(keys) { for (const key of keys) settled.delete(key); },
    routes: () => [...new Set([...mirror.keys()].map(routeAt))].filter((route) => route && route !== '_hub'),
  };
})();
