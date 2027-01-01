// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md):
// jank.js in a real browser, with real touches, keys and wheels.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { joined } from '../hub/bundle.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));
const skip = !chromeInstalled;

// In the page: browserScroll(y) scrolls as the browser itself would, through the call jank.js never wrapped. skip(ms)
// moves the page's clock on. frames counts the frames asked for, and painted() resolves two frames on, past the scroll
// events of a scroll just made. seen() → every event kept so far.
const HELPERS = () => {
  const w = /** @type {any} */ (window);
  const { scrollTo, requestAnimationFrame: ask } = window;
  const clock = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => clock() + skew;
  w.skip = (ms) => { skew += ms; };
  w.browserScroll = (y) => scrollTo(0, y);
  w.frames = 0;
  window.requestAnimationFrame = (fn) => { w.frames++; return ask(fn); };
  w.painted = () => new Promise((resolve) => ask(() => ask(() => resolve(true))));
  w.busy = (ms) => { const from = clock(); while (clock() - from < ms); };
  const kept = [];
  w.seen = () => { kept.push(...w.Jank.take()); return kept; };
  w.sheet = document.querySelector('dialog');
  // Each opens or closes the shared sheet and resolves once its slide has begun. The close ends with its slide rather
  // than on its timer, which on a busy host can run out before the slide's first frame. Each listens for its own slide
  // by name: the end of a slide in still on its way when the close starts would else close the sheet before it slides.
  const on = (event, name, fn) => {
    const heard = (e) => { if (e.animationName !== name) return; w.sheet.removeEventListener(event, heard); fn(); };
    w.sheet.addEventListener(event, heard);
  };
  const sliding = (name, move) => new Promise((resolve) => { on('animationstart', name, () => resolve(true)); move(); });
  w.slideIn = () => sliding('sheet-in', () => w.BoardUI.openSheet(w.sheet));
  w.slideOut = () => sliding('sheet-out', () => w.BoardUI.closeSheet(w.sheet, (_ms, done) => on('animationend', 'sheet-out', done)));
};
const SLOW = 'function slowWork() { busy(400); }\ndocument.querySelector("#slow").addEventListener("click", slowWork);';
// The slow script as the app loads its own: in the middle of one script, which lists where each of its files starts.
const BUNDLE = joined('js', [{ name: 'before.js', text: 'window.before = 1;' }, { name: 'slow.js', text: SLOW }, { name: 'after.js', text: 'window.after = 1;' }]);
const PAGE = `<!doctype html><html data-build="b1"><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/_hub/app/style.css"><style>html { overflow-anchor: auto !important; } body { margin: 0; } #tall { height: 4000px; } #part { height: 200px; overflow-y: auto; } #part div { height: 2000px; }</style></head><body>
<button id="slow" style="display:block;width:200px;height:60px">Slow</button><div id="part"><div></div></div><div id="top"></div><div id="tall"><p style="padding-top:1500px"><button id="far">Far</button></p></div><input id="field">
<dialog class="sheet" id="readerSheet"><h2>Sheet</h2></dialog>
<script src="/_hub/app/ui-icon-text.js"></script><script src="/_hub/app/ui-requests.js"></script><script src="/_hub/app/ui.js"></script><script src="/_hub/app/ui-sheet.js"></script><script src="/_hub/app/jank.js"></script>
<script>(${HELPERS})();</script><script src="/_hub/app/bundle.js"></script></body></html>`;

// The app's own page on the board /orch/, no board server behind it, its build telling its posts from the other page's.
const APP = fs.readFileSync(path.join(pub, 'app.html'), 'utf8').replace('{{build}}', 'app').replace('{{shape}}', '1')
  .replace('{{sidebarData}}', '{"sites":[{"route":"orch","title":"Orch","board":true,"icon":""}]}').replace(/\{\{\w+\}\}/g, '')
  .replace('</head>', '<style>html { min-height: 4000px; }</style></head>');

const chrome = sharedChrome();
let server, origin;
// Each POST the pages made, [path, body], and who waits for the next.
const posts = [];
let posted = () => {};
before(async () => {
  server = http.createServer(async (req, res) => {
    const name = path.basename(new URL(req.url, 'http://x').pathname);
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      posts.push([req.url, JSON.parse(body)]);
      res.statusCode = 204;
      res.end();
      posted();
      return;
    }
    if (req.url === '/orch/') { res.setHeader('content-type', 'text/html'); res.end(APP); return; }
    if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
    if (name === 'bundle.js') { res.setHeader('content-type', 'text/javascript'); res.end(BUNDLE); return; }
    const file = name === 'claude.js' ? fileURLToPath(new URL('../starter/public/claude.js', import.meta.url)) : path.join(pub, name);
    if (!fs.existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

// Runs fn with a phone-sized page recording, safari without Chrome's report of long frames. The page was used already,
// so a reload's old place is out of the way.
async function recording(fn, { safari = false } = {}) {
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: true });
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await tab.cdp('Page.enable');
    const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
    await tab.cdp('Page.navigate', { url: `${origin}/` });
    await loaded;
    const run = async (expression) => {
      const r = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    if (safari) await run(`Object.defineProperty(PerformanceObserver, 'supportedEntryTypes', { value: ['event'] })`);
    // The load's own resize, which explains a scroll, comes with its first frames.
    await run(`Jank.start({ page: () => 'board' }); painted().then(painted).then(() => skip(6000))`);
    const touch = (type, ...points) => tab.cdp('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
    // Every event kept so far of these kinds: a busy host makes slow taps and freezes of its own.
    const seen = async (...kinds) => (await run('painted().then(() => seen())')).filter((e) => kinds.includes(e.kind));
    await fn({ run, touch, cdp: tab.cdp, seen, jumps: () => seen('jump') });
  } finally { await tab.close(); }
}

test('a page that moves by itself is one jump, there and back, at its farthest', { skip }, () => recording(async ({ run, jumps }) => {
  await run('browserScroll(854)');
  const [jump, ...more] = await jumps();
  assert.deepEqual(more, []);
  const { at, device, ...rest } = jump;
  assert.ok(!Number.isNaN(Date.parse(at)));
  assert.ok(['Mac', 'iPad', 'Linux', 'Windows'].includes(device), device);
  assert.deepEqual(rest, { kind: 'jump', size: 854, page: 'board', build: 'b1', moved: 'page' });
  await run('browserScroll(0)');
  assert.equal((await jumps()).length, 1, 'the way back is the same jump');
  await run('skip(600); browserScroll(300)');
  assert.deepEqual((await jumps()).map((e) => e.size), [854, 300], 'a later one is its own');
}));

test('a scroll the page makes is no jump, and the browser undoing it is', { skip }, () => recording(async ({ run, jumps }) => {
  for (const scroll of ['scrollTo(0, 900)', 'scrollBy(0, 400)', `document.querySelector('#far').scrollIntoView()`, 'document.documentElement.scrollTop = 200', `document.querySelector('#part').scrollTop = 800`, `document.querySelector('#far').focus()`, 'scrollTo(0, 0)']) {
    await run(`skip(1100); ${scroll}`);
    assert.deepEqual(await jumps(), [], scroll);
  }
  // As iOS did when a closed board's page went (lovek4d/kickflip#1730): the page asks for its top and the old place comes back.
  await run('skip(1100); scrollTo(0, 854); painted()');
  await run('scrollTo(0, 0); painted().then(() => browserScroll(854))');
  assert.deepEqual((await jumps()).map((e) => [e.kind, e.size]), [['jump', 854]]);
  // The page's next scroll comes before the jump's own event.
  await run('skip(1100); scrollTo(0, 100)');
  await run('browserScroll(700); scrollBy(0, 10)');
  assert.deepEqual((await jumps()).map((e) => e.size), [854, 600]);
}));

test('a finger, its momentum, a wheel and a key scroll without a jump', { skip }, () => recording(async ({ run, cdp, jumps }) => {
  // Makes a scroll and resolves once it has ended: a gesture's call can return with its momentum still running.
  const toItsEnd = async (scroll) => {
    await run(`window.ended = new Promise((resolve) => document.addEventListener('scrollend', () => resolve(true), { once: true })); 0`);
    await scroll();
    await run('ended');
  };
  await toItsEnd(() => cdp('Input.synthesizeScrollGesture', { x: 200, y: 600, yDistance: -500, speed: 4000, preventFling: false, gestureSourceType: 'touch' }));
  assert.ok(await run('scrollY') > 300);
  assert.deepEqual(await jumps(), []);
  await run('skip(1100)');
  await toItsEnd(() => cdp('Input.synthesizeScrollGesture', { x: 200, y: 300, yDistance: -600, speed: 4000, gestureSourceType: 'mouse' }));
  assert.deepEqual(await jumps(), []);
  await run('skip(1100)');
  await toItsEnd(async () => {
    for (const type of ['rawKeyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
  });
  assert.deepEqual(await jumps(), []);
}));

test('a flick whose first scroll a busy page paints late is no jump, and a jump after it is', { skip }, () => recording(async ({ run, jumps }) => {
  await run(`(() => {
    const target = document.querySelector('#tall');
    const finger = (type, y) => {
      const touch = new Touch({ identifier: 1, target, clientX: 200, clientY: y });
      target.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === 'touchend' ? [] : [touch], changedTouches: [touch] }));
    };
    finger('touchstart', 600);
    finger('touchmove', 300);
    finger('touchend', 300);
    busy(150);
    browserScroll(400);
  })()`);
  assert.deepEqual(await jumps(), []);
  await run('skip(600); browserScroll(0)');
  assert.deepEqual((await jumps()).map((e) => e.size), [400]);
}));

test('a shorter page, growth above the reader, and a field taking focus are no jumps', { skip }, () => recording(async ({ run, jumps }) => {
  await run('scrollTo(0, 3000); painted()');
  await run(`document.querySelector('#top').style.height = '500px'; painted()`);
  assert.equal(await run('scrollY'), 3500, 'Chrome holds what the reader sees');
  await run(`document.querySelector('#tall').style.height = '1000px'`);
  assert.deepEqual(await jumps(), []);
  assert.ok(await run('scrollY') < 3000);
  await run(`document.querySelector('#field').dispatchEvent(new FocusEvent('focusin', { bubbles: true })); browserScroll(0)`);
  assert.deepEqual(await jumps(), []);
}));

test('a jump after a tap keeps what was going on: the open sheet, its slide and the time since the touch', { skip }, () => recording(async ({ run, touch, jumps }) => {
  await touch('touchStart', [300, 500]);
  await touch('touchEnd');
  await run('slideIn().then(() => { browserScroll(400); })');
  const [jump] = await jumps();
  assert.deepEqual([jump.kind, jump.sheet, jump.sheetMoving, jump.moved], ['jump', 'readerSheet', true, 'page']);
  assert.ok(Number.isInteger(jump.sinceTouch));
}));

test('a slow tap counts once, and the freeze behind it names its script', { skip }, () => recording(async ({ run, touch, seen }) => {
  // The click and the frame its script froze: on a busy host the press before it, or a frame of the load, is slow too.
  const reported = run(`new Promise((resolve) => { const got = new Set(); const look = (list) => { for (const e of list.getEntries()) if (e.name === 'click' || e.scripts?.some((s) => s.sourceURL.endsWith('/bundle.js'))) got.add(e.entryType); if (got.size === 2) resolve(true); };
    new PerformanceObserver(look).observe({ type: 'event', durationThreshold: 200 }); new PerformanceObserver(look).observe({ type: 'long-animation-frame' }); })`);
  await touch('touchStart', [100, 30]);
  await touch('touchEnd');
  await reported;
  const taps = await seen('tap');
  assert.equal(taps.length, 1);
  assert.ok(taps[0].size >= 350);
  const freeze = (await seen('freeze')).find((e) => e.cause?.file === 'slow.js');
  assert.ok(freeze.size >= 350);
  assert.equal(freeze.cause.fn, 'slowWork');
}));

test('without a report of long frames, an idle page asks for no frame, and a touch, a scroll or a sheet watches for a freeze', { skip }, () => recording(async ({ run, touch, seen }) => {
  await run(`document.querySelector('#top').style.height = '10px'; painted()`);
  assert.equal(await run('frames'), 0);
  const stopped = async (what) => {
    assert.ok(await run('frames') > 0, what);
    await run('skip(1000); painted().then(painted)');
    await run('frames = 0; painted()');
    assert.equal(await run('frames'), 0, `${what}, then nothing`);
  };
  await run('scrollTo(0, 500); painted()');
  await stopped('a scroll is watched');
  await run('slideIn()');
  await stopped('a sheet is watched');
  await run('slideOut()');
  await stopped('a closing sheet is watched');
  const before = (await seen('freeze')).length;
  await touch('touchStart', [300, 400]);
  await run('painted().then(() => busy(350)).then(painted)');
  const freezes = (await seen('freeze')).slice(before);
  assert.ok(freezes.some((e) => e.size >= 350 && e.cause === undefined), JSON.stringify(freezes));
  await touch('touchEnd');
  await stopped('a finger is watched');
}, { safari: true }));

test('a finger on something a repaint removes still lets go', { skip }, () => recording(async ({ run, touch }) => {
  await touch('touchStart', [100, 100]);
  await run(`document.querySelector('#part').remove()`);
  await touch('touchEnd');
  await run('skip(1000); painted().then(() => { frames = 0; }).then(painted)');
  assert.equal(await run('frames'), 0);
}, { safari: true }));

test("the app records from its start: a board's jump goes out as its page hides, with the kind of page and no address", { skip }, async () => {
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: true });
    await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await tab.cdp('Page.enable');
    const thrown = [];
    tab.on((m) => { if (m.method === 'Runtime.exceptionThrown') thrown.push(m.params.exceptionDetails.exception?.description); });
    await tab.cdp('Runtime.enable');
    await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'const { scrollTo: byBrowser } = window; const clock = performance.now.bind(performance); let skew = 0; performance.now = () => clock() + skew; ' });
    const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
    await tab.cdp('Page.navigate', { url: `${origin}/orch/` });
    await loaded;
    const jumpOf = () => posts.filter(([url]) => url === '/_hub/jank').flatMap(([, body]) => body.jank).find((e) => e.build === 'app' && e.kind === 'jump');
    const sent = /** @type {Promise<void>} */ (new Promise((resolve) => { posted = () => { if (jumpOf()) resolve(); }; }));
    const r = await tab.cdp('Runtime.evaluate', { awaitPromise: true, expression: `(async () => {
      const painted = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await painted();
      await painted();
      // Past the load's own resize and old place, each of which explains a scroll.
      skew = 6000;
      byBrowser.call(window, 0, 854);
      await painted();
      const kept = Jank.take();
      Jank.giveBack(kept);
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return kept.map((e) => e.kind).join();
    })()` });
    assert.equal(r.exceptionDetails, undefined);
    assert.deepEqual(thrown, []);
    assert.match(r.result.value, /jump/);
    await sent;
    const jump = jumpOf();
    assert.deepEqual([jump.size, jump.page, jump.moved], [854, 'board', 'page']);
    assert.equal(JSON.stringify(jump).includes('orch'), false);
  } finally { await tab.close(); }
});

test('what was found wrong on coming back is sent at once, and kept when that fails', { skip }, () => recording(async ({ run }) => {
  const [url, init, held, kept] = await run(`(async () => {
    const sent = [];
    let fails = false;
    window.fetch = (url, init) => { sent.push([url, init]); return fails ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true }); };
    const stuck = () => Jank.take().filter((e) => e.kind === 'stuck');
    Jank.stuck(347, { why: ['view'], woke: 'focus' });
    await painted();
    const held = stuck();
    fails = true;
    Jank.stuck(68, { why: ['slid'] });
    await painted();
    return [...sent[0], held, stuck()];
  })()`);
  assert.deepEqual([url, init.method, init.keepalive], ['/_hub/jank', 'POST', true]);
  const [{ at, device, ...event }, ...more] = JSON.parse(init.body).jank;
  assert.deepEqual(more, []);
  assert.deepEqual(event, { kind: 'stuck', size: 347, page: 'board', build: 'b1', why: ['view'], woke: 'focus' });
  assert.deepEqual([held, kept.map((e) => e.size)], [[], [68]]);
}));

test('what is left is sent as the page hides, in batches, and kept when the browser refuses it', { skip }, () => recording(async ({ run }) => {
  const sent = await run(`(async () => {
    const sent = [];
    let takes = false;
    navigator.sendBeacon = (url, body) => { if (takes) sent.push([url, body]); return takes; };
    // A busy host's own freezes go first, so only these are left.
    Jank.take();
    Jank.giveBack(Array.from({ length: 45 }, (_, n) => ({ n })));
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    takes = true;
    document.dispatchEvent(new Event('visibilitychange'));
    return Promise.all(sent.map(async ([url, body]) => [url, body.type, JSON.parse(await body.text()).jank.map((e) => e.n)]));
  })()`);
  assert.deepEqual(sent.map(([url, type, list]) => [url, type, list.length]), [['/_hub/jank', 'application/json', 40], ['/_hub/jank', 'application/json', 5]]);
  assert.deepEqual(sent.flatMap(([, , list]) => list), Array.from({ length: 45 }, (_, n) => n));
}));
