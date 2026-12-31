// The hub's one event stream, GET /_hub/stream, which the app shell holds in place of a stream per board
// (docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md). While any page listens, the hub holds each board server's own
// api/stream (docs/adr/2026-10-29-1639-the-board-reloads-on-a-change-signal.md) and passes each change on as
// `event: change` with data {route}, and each log of a board's that grew as `event: grew` with the same
// ([What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)). A board whose stream comes back, such as after a restart, gets one change too,
// since it may have changed while its stream was down. `event: sidebar` carries what /_hub/sidebar.json would answer
// whenever that differs from the last one sent in more than its stamp: after a board's change; as each of the hub's own passes ends, such as the
// machine check or a reconcile (docs/adr/2026-12-25-1130-every-change-the-sidebar-draws-is-sent-as-it-is-made.md); when a
// board's data/watcher.json is written or removed, since a session's watcher starting or exiting is what the sidebar's
// listening word follows (boards.mjs listenState), a write that only moves its checks counter waking nothing; and on the
// hub's 15 s clock for what nothing reports, such as a page's waiting count or a session's context.
// `event: hub`, with no data, tells a shown hub page to read /_hub/api/hub and /_hub/api/settings again: at once after a
// write that changes what they answer or a pass that changed the sidebar, and on the 15 s clock for what neither reports
// (docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md). Every other page ignores it.
// `event: load` carries each new minute's reading of the host's load
// ([Host load comes with each minute's reading](../docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md)):
// machine-load.mjs hostLoad's data with that one sample, and after, the time of the sample before it or null, by which a
// page knows whether it holds every sample up to it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// targets() → [{route, port}], the boards to hold; sidebar({fresh, look}) → the sidebar data, fresh naming the routes whose
// waiting counts to refetch and look marking the 15-second look, which asks every board; watched() → [{route, dir}], the boards whose data/watcher.json to watch; watch is fs.watch, which a test replaces.
// → {handle(req, res), close(), refresh(), check(), look(ticked), load(read), afterSave(req, res, p), reconcile()}; the hub's 15 s clock runs look() and reconcile()
// (shared/polls.mjs), and the stream's own timer is the ping
export function hubStream({ targets, watched = () => [], sidebar, pingMs = 25_000, settleMs = 300, lookWaitMs = 3000, watch = fs.watch, log = () => {} }) {
  const clients = new Set(); // open responses
  const upstreams = new Map(); // route → {port, req}
  const watchers = new Map(); // dir → fs.FSWatcher on dir/data
  const watcherSeen = new Map(); // dir → data/watcher.json without its checks counter, as last seen
  const opened = new Set(); // routes whose stream has opened since the first page started listening
  let lastSidebar = null; // the newest read, as its event's data
  let lastDrawn = null; // the same without its stamp, which says whether a read differs
  let lastSample = null; // the time of the newest load sample sent
  let timers = [];
  // What the next read does: the routes to ask afresh, whether it is a look, and whether a difference sends the hub signal too.
  const nothing = () => ({ fresh: new Set(), look: false, hub: false });
  let pending = nothing();
  let sidebarTimer = null;
  let reading = Promise.resolve(); // the newest read
  let queued = null; // that read while it hasn't begun

  const write = (text) => { for (const res of clients) res.write(text); };
  const sidebarTo = (res, json) => res.write(`event: sidebar\ndata: ${json}\n\n`);
  const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

  // One read at a time, so an older one never lands on a newer: asks made while one runs share the next.
  function refreshSidebar() {
    return queued ||= reading = reading.then(readSidebar);
  }
  async function readSidebar() {
    const { fresh, look, hub } = pending;
    queued = null;
    forget();
    let data;
    try { data = await sidebar({ fresh, look }); } catch (e) { log(`sidebar for the stream failed: ${e.message}`); return; }
    if (!clients.size) return;
    const json = JSON.stringify(data);
    const drawn = JSON.stringify({ ...data, stamp: undefined });
    const same = drawn === lastDrawn;
    // A page that opens later gets the newest stamp, so it takes this one over an older answer it holds.
    lastSidebar = json;
    lastDrawn = drawn;
    if (same) return;
    for (const res of clients) sidebarTo(res, json);
    if (hub) write(event('hub', {}));
  }
  // Drops what the next read was to do, and its timer.
  function forget() {
    clearTimeout(sidebarTimer);
    sidebarTimer = null;
    pending = nothing();
  }
  function sidebarSoon() {
    sidebarTimer ||= setTimeout(refreshSidebar, settleMs);
  }

  function changed(route) {
    write(event('change', { route }));
    pending.fresh.add(route);
    sidebarSoon();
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
          // Nothing the sidebar draws, so it reads nothing.
          else if (/^event: ?grew$/m.test(block)) write(event('grew', { route }));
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
    forget();
    for (const u of upstreams.values()) u.req?.destroy();
    upstreams.clear();
    for (const w of watchers.values()) w.close();
    watchers.clear();
    watcherSeen.clear();
    opened.clear();
    lastSidebar = null;
    lastDrawn = null;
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
  const refresh = () => { if (clients.size) { write(event('hub', {})); pending.hub = false; return refreshSidebar(); } };
  const look = () => { pending.look = clients.size > 0; return refresh(); };
  // The end of a machine check: read() → hostLoad's data, asked for only with a page open, and sent once for each sample.
  async function load(read) {
    if (!clients.size) return;
    const { samples, ...now } = await read();
    const sample = samples.at(-1);
    if (!sample || sample.at === lastSample) return;
    lastSample = sample.at;
    write(event('load', { ...now, after: samples.at(-2)?.at ?? null, samples: [sample] }));
  }

  // refresh() sends the hub signal, and the sidebar when it differs. check() sends both only when the sidebar differs: a
  // pass of the hub's calls it as it ends, whatever it found, and passes ending together share one read. look(ticked) is the
  // 15-second look, a refresh once the tick's checks (ticked, a promise) have written, or lookWaitMs on with one still
  // running, whose own check() sends what it finds. reconcile() reconnects a board stream that dropped and watches each
  // board's watcher file.
  return {
    handle, close, load,
    reconcile: () => { if (clients.size) { reconcile(); watchWatchers(); } },
    refresh,
    check: () => { if (clients.size) { pending.hub = true; sidebarSoon(); } },
    look: (ticked) => (ticked ? Promise.race([ticked, new Promise((resolve) => setTimeout(resolve, lookWaitMs).unref())]).then(look) : look()),
    // Runs refresh() once res has answered a write to one of the hub's settings.
    afterSave(req, res, p) {
      if (req.method === 'POST' && /^\/_hub\/(settings|claude-login)\//.test(p)) res.once('finish', () => { if (res.statusCode < 400) refresh(); });
    },
  };
}
