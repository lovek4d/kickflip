// The hub's one event stream, GET /_hub/stream, which the app shell holds in place of a stream per board
// (docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md). While any page listens, the hub holds each board server's own
// api/stream (docs/adr/2026-10-29-1639-the-board-reloads-on-a-change-signal.md) and passes each change on as
// `event: change` with data {route}. A board whose stream comes back, such as after a restart, gets one change too,
// since it may have changed while its stream was down. `event: sidebar` carries what /_hub/sidebar.json would answer
// whenever that differs from the last one sent: after a board's change, and on the hub's 15 s clock for what no stream reports,
// such as a site going down or a page's waiting count; and when a board's data/watcher.json is written or removed, since
// a session's watcher starting or exiting is what the sidebar's listening word follows (boards.mjs listenState); a write that only moves its checks counter wakes nothing.
// `event: hub`, with no data, tells a shown hub page to read /_hub/api/hub and /_hub/api/settings again: at once after a
// write that changes what they answer, and on the 15 s clock for what no write reports, such as usage and link health
// (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md). Every other page ignores it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// targets() → [{route, port}], the boards to hold; sidebar({fresh, look}) → the sidebar data, fresh naming the routes whose
// waiting counts to refetch and look marking the 15-second look, which asks every board; watched() → [{route, dir}], the boards whose data/watcher.json to watch; watch is fs.watch, which a test replaces.
// → {handle(req, res), close(), refresh(), look(), afterSave(req, res, p), reconcile()}; the hub's 15 s clock runs look() and reconcile()
// (shared/polls.mjs), and the stream's own timer is the ping
export function hubStream({ targets, watched = () => [], sidebar, pingMs = 25_000, settleMs = 300, watch = fs.watch, log = () => {} }) {
  const clients = new Set(); // open responses
  const upstreams = new Map(); // route → {port, req}
  const watchers = new Map(); // dir → fs.FSWatcher on dir/data
  const watcherSeen = new Map(); // dir → data/watcher.json without its checks counter, as last seen
  const opened = new Set(); // routes whose stream has opened since the first page started listening
  let lastSidebar = null;
  let timers = [];
  let pendingFresh = new Set();
  let sidebarTimer = null;

  const write = (text) => { for (const res of clients) res.write(text); };
  const sidebarTo = (res, json) => res.write(`event: sidebar\ndata: ${json}\n\n`);
  const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

  async function refreshSidebar(fresh = [], look = false) {
    let data;
    try { data = await sidebar({ fresh: new Set(fresh), look }); } catch (e) { log(`sidebar for the stream failed: ${e.message}`); return; }
    const json = JSON.stringify(data);
    if (json === lastSidebar) return;
    lastSidebar = json;
    for (const res of clients) sidebarTo(res, json);
  }
  function sidebarSoon(route) {
    if (route) pendingFresh.add(route);
    if (sidebarTimer) return;
    sidebarTimer = setTimeout(() => {
      sidebarTimer = null;
      const fresh = [...pendingFresh];
      pendingFresh = new Set();
      refreshSidebar(fresh);
    }, settleMs);
  }

  function changed(route) {
    write(event('change', { route }));
    sidebarSoon(route);
  }

  function connect(route, port) {
    const u = { port, req: null };
    upstreams.set(route, u);
    const drop = () => {
      if (upstreams.get(route) === u) upstreams.delete(route);
      u.req?.destroy();
    };
    u.req = http.get({ host: '127.0.0.1', port, path: '/api/stream', headers: { accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); drop(); return; }
      if (opened.has(route)) changed(route);
      opened.add(route);
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.replace(/\r\n/g, '\n');
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (/^event: ?change$/m.test(block)) changed(route);
        }
      });
      res.on('close', drop);
      res.on('error', drop);
    });
    u.req.on('error', drop);
  }

  function reconcile() {
    let want;
    try { want = new Map(targets().map((t) => [t.route, t.port])); } catch (e) { log(`stream targets failed: ${e.message}`); return; }
    for (const [route, u] of upstreams) {
      if (want.get(route) !== u.port) { upstreams.delete(route); u.req?.destroy(); }
    }
    for (const [route, port] of want) if (!upstreams.has(route)) connect(route, port);
  }

  // watcher.json without the checks counter the watcher bumps on every empty pass, which the sidebar doesn't show;
  // null when the file is gone.
  function watcherState(dir) {
    try {
      const { checks, ...rest } = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'watcher.json'), 'utf8'));
      return JSON.stringify(rest);
    } catch { return null; }
  }
  function watcherWritten(dir) {
    const state = watcherState(dir);
    if (watcherSeen.get(dir) === state) return;
    watcherSeen.set(dir, state);
    sidebarSoon();
  }

  // fs.watch on the data folder, not the file, which is replaced when written; a folder that doesn't exist yet is tried again on the next reconcile.
  function watchWatchers() {
    let want;
    try { want = new Set(watched().map((w) => w.dir)); } catch (e) { log(`stream watched failed: ${e.message}`); return; }
    for (const [dir, w] of watchers) if (!want.has(dir)) { w.close(); watchers.delete(dir); watcherSeen.delete(dir); }
    for (const dir of want) {
      if (watchers.has(dir)) continue;
      try {
        const w = watch(path.join(dir, 'data'), (_, name) => { if (name === 'watcher.json') watcherWritten(dir); });
        w.on('error', () => { w.close(); watchers.delete(dir); });
        watchers.set(dir, w);
        watcherSeen.set(dir, watcherState(dir));
      } catch {}
    }
  }

  function startHolding() {
    reconcile();
    watchWatchers();
    timers = [setInterval(() => write(': ping\n\n'), pingMs)]; // poll: stream-ping
  }
  function stopHolding() {
    for (const t of timers) clearInterval(t);
    timers = [];
    clearTimeout(sidebarTimer);
    sidebarTimer = null;
    pendingFresh = new Set();
    for (const u of upstreams.values()) u.req?.destroy();
    upstreams.clear();
    for (const w of watchers.values()) w.close();
    watchers.clear();
    watcherSeen.clear();
    opened.clear();
    lastSidebar = null;
  }

  // Written straight to the socket, unbuffered and never gzipped, like each board's own stream.
  function handle(req, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    clients.add(res);
    if (clients.size === 1) startHolding();
    if (lastSidebar) sidebarTo(res, lastSidebar);
    else refreshSidebar();
    req.on('close', () => {
      clients.delete(res);
      if (!clients.size) stopHolding();
    });
  }

  function close() {
    for (const res of clients) res.end();
    clients.clear();
    stopHolding();
  }

  // → a promise of the sidebar having been read and sent, or undefined with no page open.
  const refresh = (look = false) => { if (clients.size) { write(event('hub', {})); return refreshSidebar([], look); } };

  // refresh() sends the hub signal, and the sidebar when it differs; look() does the same as the 15-second look; reconcile() reconnects a board stream that dropped and watches each board's watcher file.
  return {
    handle, close,
    reconcile: () => { if (clients.size) { reconcile(); watchWatchers(); } },
    refresh: () => refresh(),
    look: () => refresh(true),
    // Runs refresh() once res has answered a write to one of the hub's settings.
    afterSave(req, res, p) {
      if (req.method === 'POST' && /^\/_hub\/(settings|push|claude-login)\//.test(p)) res.once('finish', () => { if (res.statusCode < 400) refresh(); });
    },
  };
}
