// IndexedDB's object stores in memory, as it answers: asynchronously, each value a copy, its keys in order, and a
// transaction that fails leaving its store as it was. They outlive a page, so another one given the same stores is that
// page loaded again. records is the boards' copies as stored (public/ui-snapshot.js saveBoard), rows each board's copy put
// together, by its URL, pages the side pages', files the picked files', stores them all by name, and written the key of
// each record put in records, of which boardPuts counts the saves. broken: every open fails, as in a browser that refuses
// storage. full(): whether the device has no room, when a save fails. A page needs keyRange as its IDBKeyRange.
export const keyRange = { bound: (lower, upper) => ({ lower, upper }) };

/** @param {{broken?: boolean, full?: () => boolean}} [options] */
export function memoryIndexedDB({ broken = false, full = () => false } = {}) {
  const stores = new Map();
  const written = [];
  const later = (fn) => Promise.resolve().then(fn);
  const db = {
    close() {},
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore(name) { stores.set(name, new Map()); },
    deleteObjectStore(name) { stores.delete(name); },
    transaction(name) {
      const rows = stores.get(name);
      const before = new Map(rows);
      /** @type {any} */
      const tx = {};
      // A request made in another's onsuccess keeps the transaction open, so it completes once none is left.
      let open = 0;
      let failed = false;
      const ask = (fn) => {
        /** @type {any} */
        const req = {};
        open++;
        later(() => {
          if (failed) return;
          try { req.result = fn(); } catch (e) {
            failed = true;
            rows.clear();
            for (const [k, v] of before) rows.set(k, v);
            tx.error = e;
            tx.onabort?.();
            return;
          }
          req.onsuccess?.();
          if (--open === 0) tx.oncomplete?.();
        });
        return req;
      };
      const put = (v, k) => {
        if (full()) throw new Error('QuotaExceededError');
        rows.set(k, structuredClone(v));
        if (name === 'records') written.push(k);
      };
      const keysIn = (range) => [...rows.keys()].filter((k) => !range || (k >= range.lower && k <= range.upper)).sort();
      tx.objectStore = () => ({ get: (k) => ask(() => structuredClone(rows.get(k))), put: (v, k) => ask(() => put(v, k)),
        getAll: (range) => ask(() => keysIn(range).map((k) => structuredClone(rows.get(k)))),
        getAllKeys: (range) => ask(() => keysIn(range)),
        delete: (k) => ask(() => { for (const key of typeof k === 'string' ? [k] : keysIn(k)) rows.delete(key); }) });
      return tx;
    },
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
    open() {
      /** @type {any} */
      const req = {};
      later(() => {
        if (broken) { req.error = new Error('refused'); req.onerror?.(); return; }
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}
