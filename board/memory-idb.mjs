// IndexedDB's object stores in memory, as it answers: asynchronously, each value a copy. They outlive a page, so another
// one given the same stores is that page loaded again. rows is the boards store, pages the side pages', files the picked
// files', and boardPuts how often a board's copy was written. broken: every open fails, as in a browser that refuses
// storage. full(): whether the device has no room, when a save fails.
/** @param {{broken?: boolean, full?: () => boolean}} [options] */
export function memoryIndexedDB({ broken = false, full = () => false } = {}) {
  const stores = new Map();
  let boardPuts = 0;
  const later = (fn) => Promise.resolve().then(fn);
  const db = {
    close() {},
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore(name) { stores.set(name, new Map()); },
    transaction(name) {
      const rows = stores.get(name);
      /** @type {any} */
      const tx = {};
      // A request made in another's onsuccess keeps the transaction open, so it completes once none is left.
      let open = 0;
      const ask = (fn) => {
        /** @type {any} */
        const req = {};
        open++;
        later(() => {
          try { req.result = fn(); } catch (e) { tx.error = e; tx.onabort?.(); return; }
          req.onsuccess?.();
          if (--open === 0) tx.oncomplete?.();
        });
        return req;
      };
      const put = (v, k) => {
        if (full()) throw new Error('QuotaExceededError');
        rows.set(k, structuredClone(v));
        if (name === 'boards') boardPuts++;
      };
      tx.objectStore = () => ({ get: (k) => ask(() => structuredClone(rows.get(k))), put: (v, k) => ask(() => put(v, k)),
        getAllKeys: () => ask(() => [...rows.keys()]), delete: (k) => ask(() => { rows.delete(k); }) });
      return tx;
    },
  };
  return {
    get boardPuts() { return boardPuts; },
    get rows() { return stores.get('boards'); },
    get pages() { return stores.get('pages'); },
    get files() { return stores.get('files'); },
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
