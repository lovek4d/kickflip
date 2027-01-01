// docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md
// BoardUI.pageCopy.refill in headless Chrome at 390px over real IndexedDB: the hub page's and its settings' copies
// of another shape are refilled, a copy of this shape is left alone and never asked for, and of two
// answers the one the hub stamped higher is the copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'draft-record.js', 'device-store.js', 'ui-snapshot.js', 'hub-kit.js'];

function scenario() {
  const out = /** @type {Record<string, any>} */ ({});
  const { BoardUI } = /** @type {any} */ (globalThis);
  const URLS = ['/_hub/api/hub', '/_hub/api/settings'];
  const wipe = () => new Promise((ok) => { const r = indexedDB.deleteDatabase('kickflip-boards'); r.onsuccess = r.onerror = r.onblocked = () => ok(undefined); });
  const bodies = async () => Object.fromEntries(await Promise.all(URLS.map(async (u) => [u, (await BoardUI.pageCopy.read(u))?.body ?? null])));
  (async () => {
    await wipe();
    // Another shape's copies are refilled, as HubKit.live reads them.
    for (const u of URLS) await BoardUI.pageCopy.save(u, { shape: 'old', data: { was: u } });
    const asked = [];
    await BoardUI.pageCopy.refill(URLS, 'new', async (u) => { asked.push(u); return { now: u }; });
    out.refilled = { asked, bodies: await bodies() };
    // This shape's copies are neither asked for nor replaced.
    const again = [];
    await BoardUI.pageCopy.refill(URLS, 'new', async (u) => { again.push(u); return { other: u }; });
    out.kept = { asked: again, bodies: await bodies() };
    // A failed answer leaves the copy as it was.
    await wipe();
    await BoardUI.pageCopy.save(URLS[0], { shape: 'old', data: { was: 1 } });
    await BoardUI.pageCopy.refill(URLS, 'new', async (u) => { if (u === URLS[0]) throw new Error('down'); return { now: u }; });
    out.failed = await bodies();
    // The hub page saves while the refill's answer is out: the one the hub stamped higher stays, whichever lands last.
    const raced = async (live, late) => {
      await wipe();
      await BoardUI.pageCopy.save(URLS[0], { shape: 'old', data: { stamp: 99 } });
      await BoardUI.pageCopy.refill([URLS[0]], 'new', async () => { await BoardUI.pageCopy.saveAnswer(URLS[0], 'new', { stamp: live }); return { stamp: late }; });
      return (await bodies())[URLS[0]];
    };
    out.raced = [await raced(2, 1), await raced(1, 2)];
    // Two saves at once, the older one last.
    await Promise.all([BoardUI.pageCopy.saveAnswer(URLS[0], 'new', { stamp: 4 }), BoardUI.pageCopy.saveAnswer(URLS[0], 'new', { stamp: 3 })]);
    out.crossed = (await bodies())[URLS[0]];
    out.width = innerWidth;
  })().catch((e) => { out.error = String(e?.stack || e); }).finally(() => {
    document.body.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify(out) }));
  });
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script>addEventListener('error', (e) => { if (!document.getElementById('probe')) document.documentElement.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify({ error: e.message + ' at ' + e.filename + ':' + e.lineno }) })); });</script>
</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

async function serve(run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try { return await run(`http://localhost:${port}/page.html`); } finally { server.close(); }
}

test("the refill saves the hub page's and settings' answers over another shape's, leaves this shape's copy, a failed answer and a newer save alone", { skip: !chromeInstalled }, async () => {
  const got = await serve((url) => chrome.probe(url, 390));
  assert.equal(got.error, undefined, got.error);
  assert.equal(got.width, 390);
  assert.deepEqual(got.refilled.asked, ['/_hub/api/hub', '/_hub/api/settings']);
  assert.deepEqual(got.refilled.bodies, {
    '/_hub/api/hub': { shape: 'new', data: { now: '/_hub/api/hub' } },
    '/_hub/api/settings': { shape: 'new', data: { now: '/_hub/api/settings' } },
  });
  assert.deepEqual(got.kept.asked, [], 'this shape\'s copies are not asked for');
  assert.deepEqual(got.kept.bodies, got.refilled.bodies);
  assert.deepEqual(got.failed['/_hub/api/hub'], { shape: 'old', data: { was: 1 } });
  assert.deepEqual(got.failed['/_hub/api/settings'], { shape: 'new', data: { now: '/_hub/api/settings' } });
  assert.deepEqual(got.raced, [{ shape: 'new', data: { stamp: 2 } }, { shape: 'new', data: { stamp: 2 } }]);
  assert.deepEqual(got.crossed, { shape: 'new', data: { stamp: 4 } });
});
