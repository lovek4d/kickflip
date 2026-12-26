// The drafts' route of a board or the hub (shared/drafts.mjs) for a page's tests, held in memory so it answers at once:
// the newest change to each field wins. Pages given the same server are the owner's devices.
//   const server = draftServer();
//   serveDrafts(win, server)   win's fetch asks server for <root>/api/drafts, and win.fetch as the test sets it for the rest
//   server.kept(root, id)      the draft's fields as kept there
//   server.refuse              an error the next saves are refused with, '' for none
export function draftServer() {
  const roots = new Map();
  let saves = 0;
  const server = {
    refuse: '',
    kept: (root, id) => JSON.parse(JSON.stringify(roots.get(root)?.[id]?.fields ?? {})),
    /** @param {string} url @param {{ method?: string, body?: any }} [options] */
    answer(url, { method = 'GET', body } = {}) {
      const root = new URL(url, 'https://mac.ts.net').pathname.replace(/\/api\/drafts$/, '');
      if (!roots.has(root)) roots.set(root, {});
      const drafts = roots.get(root);
      let status = 200, out = { drafts };
      if (method === 'POST' && server.refuse) { status = 400; out = /** @type {any} */ ({ error: server.refuse }); }
      else if (method === 'POST') {
        const { id, fields = {}, times = {}, ...rest } = JSON.parse(body);
        const had = drafts[id] ?? { fields: {}, times: {} };
        const newer = Object.keys(times).filter((name) => times[name] >= (had.times[name] ?? ''));
        const kept = { ...rest, fields: { ...had.fields }, times: { ...had.times }, at: new Date(Date.UTC(2026, 0, 1) + ++saves).toISOString() };
        for (const name of newer) { kept.times[name] = times[name]; if (fields[name] === null) delete kept.fields[name]; else kept.fields[name] = fields[name]; }
        drafts[id] = kept;
        out = kept;
      }
      const text = JSON.stringify(out);
      return { ok: status === 200, status, json: async () => JSON.parse(text), text: async () => text };
    },
  };
  return server;
}

export function serveDrafts(win, server) {
  const over = (other) => (url, options) => (/\/api\/drafts$/.test(String(url)) ? Promise.resolve(server.answer(String(url), options)) : other(url, options));
  let fetch = over(win.fetch);
  Object.defineProperty(win, 'fetch', { configurable: true, enumerable: true, get: () => fetch, set: (fn) => { fetch = over(fn); } });
}
