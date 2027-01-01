// IndexedDB's object stores in memory, as it answers: asynchronously, each value a copy, its keys in order, and a
// transaction that fails leaving its store as it was. They outlive a page, so another one given the same stores is that
// page loaded again. records is the boards' copies as stored (public/ui-snapshot.js saveBoard), rows each board's copy put
// together, by its URL, pages the side pages', files the picked files', stores them all by name, and written the key of
// each record put in records, of which boardPuts counts the saves. broken: every open fails, as in a browser that refuses
// storage. silent(): whether an open is left with no answer. full(): whether the device has no room, when a save fails.
// connections are the open ones: drop() ends each as the browser does, its onclose called. A transaction waits for the
// ones before it on its stores. A page needs keyRange as its IDBKeyRange.
export const keyRange = { bound: (lower, upper) => ({ lower, upper }) };

/** @param {{broken?: boolean, silent?: () => boolean, full?: () => boolean}} [options] */
export function memoryIndexedDB({ broken = false, silent = () => false, full = () => false } = {}) {
  const stores = new Map();
  const written = [];
  const later = (fn) => Promise.resolve().then(fn);
  // By database, the version it was last opened at.
  const versions = new Map();
  /** @type {Set<any>} */
  const connections = new Set();
  const tabs = new Set();
  // The transactions not yet over, in order, each {names, writes, start}.
  const live = [];
  const waitsFor = (b) => live.slice(0, live.indexOf(b)).some((a) => (a.writes || b.writes) && a.names.some((n) => b.names.includes(n)));
  const connection = () => {
    /** @type {any} */
    const db = {
      close() { connections.delete(db); },
      objectStoreNames: { contains: (name) => stores.has(name) },
      createObjectStore(name) { stores.set(name, new Map()); },
      deleteObjectStore(name) { stores.delete(name); },
      transaction(storeNames, mode = 'readonly') {
        if (!connections.has(db)) throw new Error('InvalidStateError');
        const names = [storeNames].flat();
        /** @type {any} */
        const tx = {};
        // A request made in another's onsuccess keeps the transaction open, so it completes once none is left.
        let open = 0;
        let over = false;
        let started = false;
        /** @type {Map<string, Map<string, any>>} */
        let before;
        const asked = [];
        const end = (told) => {
          over = true;
          live.splice(live.indexOf(own), 1);
          told?.();
          for (const next of [...live]) next.start();
        };
        const own = { names, writes: mode === 'readwrite', start() {
          if (started || waitsFor(own)) return;
          started = true;
          before = new Map(names.map((name) => [name, new Map(stores.get(name))]));
          for (const run of asked) later(run);
          later(() => { if (!open && !over) end(tx.oncomplete); });
        } };
        live.push(own);
        const ask = (fn) => {
          /** @type {any} */
          const req = {};
          open++;
          const run = () => {
            if (over) return;
            try { req.result = fn(); } catch (e) {
              for (const [name, rows] of before) {
                stores.get(name).clear();
                for (const [k, v] of rows) stores.get(name).set(k, v);
              }
              tx.error = e;
              end(tx.onabort);
              return;
            }
            req.onsuccess?.();
            if (--open === 0) end(tx.oncomplete);
          };
          if (started) later(run); else asked.push(run);
          return req;
        };
        tx.objectStore = (name) => {
          const rows = stores.get(name);
          const put = (v, k) => {
            if (full()) throw new Error('QuotaExceededError');
            rows.set(k, structuredClone(v));
            if (name === 'records') written.push(k);
          };
          const keysIn = (range) => [...rows.keys()].filter((k) => !range || (k >= range.lower && k <= range.upper)).sort();
          return { get: (k) => ask(() => structuredClone(rows.get(k))), put: (v, k) => ask(() => put(v, k)),
            getAll: (range) => ask(() => keysIn(range).map((k) => structuredClone(rows.get(k)))),
            getAllKeys: (range) => ask(() => keysIn(range)),
            delete: (k) => ask(() => { for (const key of typeof k === 'string' ? [k] : keysIn(k)) rows.delete(key); }) };
        };
        own.start();
        return tx;
      },
    };
    return db;
  };
  const isHead = (key) => !key.includes('#');
  // Each head with its parts in the place each has in a copy.
  const copies = () => new Map([...stores.get('records') || []].filter(([key]) => isHead(key)).map(([key, { order, ...head }]) => {
    /** @type {any} */
    const parts = { board: {}, items: {}, threads: {}, notes: {}, prototypes: {}, resolved: {}, runs: {}, activity: {}, outputs: {} };
    for (const [at, part] of stores.get('records')) {
      if (!at.startsWith(`${key}#`)) continue;
      const [, row, name] = /** @type {RegExpMatchArray} */ (at.slice(key.length + 1).match(/^(\w+)\/(.*)$/));
      const [task, log] = name.split('#');
      const things = parts[row];
      if (log === undefined) things[task] = part;
      else if (row === 'activity' || log === 'build') (things[task] ||= {})[log] = part;
      else ((things[task] ||= {}).scripts ||= {})[log] = part;
    }
    const { board, items, ...kept } = parts;
    return [key, { ...head, board: { ...board, items: order.map((k) => items[k]) }, ...kept }];
  }));
  return {
    written,
    get boardPuts() { return written.filter(isHead).length; },
    get records() { return stores.get('records'); },
    get rows() { return copies(); },
    get pages() { return stores.get('pages'); },
    get files() { return stores.get('files'); },
    stores,
    connections,
    // The browser's, which its tabs hear each other by.
    BroadcastChannel: class {
      constructor() { tabs.add(this); this.fns = []; }
      addEventListener(_type, fn) { this.fns.push(fn); }
      postMessage(data) { for (const tab of tabs) if (tab !== this) later(() => { for (const fn of tab.fns) fn({ data: structuredClone(data) }); }); }
    },
    drop() { for (const db of [...connections]) { db.close(); db.onclose?.(); } },
    open(name, asked = 1) {
      /** @type {any} */
      const req = {};
      if (silent()) return req;
      later(() => {
        if (broken) { req.error = new Error('refused'); req.onerror?.(); return; }
        req.result = connection();
        connections.add(req.result);
        if (asked > (versions.get(name) ?? 0)) { versions.set(name, asked); req.onupgradeneeded?.(); }
        req.onsuccess?.();
      });
      return req;
    },
  };
}
