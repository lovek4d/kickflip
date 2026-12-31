// [A thing is new until its line has been on screen](../docs/adr/2026-12-25-0610-a-thing-is-new-until-its-line-has-been-on-screen.md)
// What arrives on an open task in headless Chrome, with the board's real scripts and styles: a message and a question
// count as new until their lines have been on screen, whether or not they arrive in view.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { untilInPage } from '../shared/page-wait.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const shared = fileURLToPath(new URL('../shared/', import.meta.url));

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);

const at = (minute) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`;
const long = (name) => Array.from({ length: 12 }, (_, i) => `${name}, paragraph ${i + 1}.`).join('\n\n');
const message = (minute, name) => ({ ts: at(minute), who: 'claude', text: long(name) });
const asked = (minute) => ({ ts: at(minute), who: 'claude', kind: 'hub', line: 'questions-added', mark: '', text: '1 question added', link: 'questions.html#q1', questions: ['q1'], open: true, tone: 'orange' });
const READ = [message(1, 'One'), message(2, 'Two'), message(3, 'Three')];

// Runs in the page: mounts a board of one open task, read up to readAt, whose thread is thread and whose open questions
// were asked at askedAt. win.arrive(line, {othersAt, askedAt}) adds a line to the thread and reloads the board.
function mount({ thread, readAt, othersAt, askedAt, lane = 'review' }) {
  const win = /** @type {any} */ (window);
  const lines = [...thread];
  let version = 1;
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const card = () => ({ key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane, title:'Search reads names', internal: true, hasNotes: false, deps: [], blockedBy: [], manualSteps: [], othersAt: [...othersAt], readAt, tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [],
    questions: askedAt.length ? { topic: 'item:w/T-21', state: 'open', open: askedAt.length, answered: 0, replied: 0, resolved: 0, first: 'q1', askedAt: [...askedAt], fromAsks: false } : null });
  const board = () => ({ version, title: 'Shop', generatedAt: new Date().toISOString(), items: [card()], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? board() : p.endsWith('/api/thread') ? lines : p.endsWith('/api/sync') ? { threads: { 'w/T-21': lines }, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  win.view = win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true });
  win.view.B.state.openItems.add('w/T-21');
  win.view.mount();
  win.arrive = async (line, times) => {
    lines.push(line);
    othersAt.push(...(times.othersAt || []));
    askedAt.push(...(times.askedAt || []));
    version++;
    await win.view.B.loadBoard();
    await win.view.B.loadThread('w/T-21', { force: true });
  };
}

/** @type {http.Server} */
let pages;
let origin = '';
/** @type {object} */
let opening;
before(async () => {
  pages = http.createServer((req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://x');
    const name = path.basename(pathname);
    if (name === 'page.html') {
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${JSON.stringify(opening)})</script></body></html>`);
      return;
    }
    const file = [pub, shared].map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (pages.address()).port}`;
});
after(() => { pages.close(); });

// Runs in the page: the task's new-message count, the lines watched as unread, and whether its thread has n messages.
function measure() {
  return {
    count: document.querySelector('details.item summary .card-unread')?.textContent ?? null,
    watched: [...document.querySelectorAll('.thread [data-unread]')].map((el) => el.getAttribute('data-unread')),
    messages: document.querySelectorAll('.thread .msg').length,
  };
}

// Opens the page on data, size wide and high, and runs fn({ev, reach, show}) on it.
async function onPage(data, fn, size = { width: 390, height: 700 }) {
  opening = data;
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    // The page as measured in the first frame the condition holds of it, or as it stands once the wait runs out, for the
    // assertions to name.
    const reach = (condition) => ev(untilInPage(`((at) => (${condition})(at) && at)((${measure})())`, `(${measure})()`));
    // Chrome reports to observers in the order they were made, so once a new one has its first report the page's own
    // have had theirs of the layout as it now is.
    const settled = () => ev('new Promise((ok) => { const last = new IntersectionObserver(() => { last.disconnect(); ok(); }); last.observe(document.body); })');
    const show = async (selector) => { await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center', behavior: 'instant' })`); await settled(); };
    await tab.cdp('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
    await tab.cdp('Page.navigate', { url: `${origin}/page.html` });
    await loaded;
    await fn({ ev, reach, show, settled });
  } finally { await tab.close(); }
}

const options = { skip: !chromeInstalled };
const line = (ts) => `.thread [data-unread="${ts}"] > *`;

test('a message and then a question arriving out of view on an open task each count at once, until scrolled to', options, async () => {
  await onPage({ thread: READ, readAt: at(3), othersAt: [at(1), at(2), at(3)], askedAt: [] }, async ({ ev, reach, show, settled }) => {
    await reach((p) => p.messages === 3);
    await ev('window.scrollTo(0, 0)');
    await ev(`window.arrive(${JSON.stringify(message(10, 'Four'))}, { othersAt: ['${at(10)}'] })`);
    await settled();
    assert.equal((await reach((p) => p.count === '1 new message')).count, '1 new message');
    await ev(`window.arrive(${JSON.stringify(asked(20))}, { askedAt: ['${at(19)}'] })`);
    await settled();
    assert.equal((await reach((p) => p.count === '2 new messages')).count, '2 new messages', 'the question counts while its line is out of view');
    await ev(`document.querySelector('${line(at(10))}').scrollIntoView({ block: 'end', behavior: 'instant' })`);
    await settled();
    assert.equal((await reach((p) => p.count === '1 new message')).count, '1 new message', 'the message has been on screen, the question not');
    await show(line(at(20)));
    assert.equal((await reach((p) => p.count === null)).count, null);
  });
});

test('a question alone arriving out of view on an open task counts until its line is on screen', options, async () => {
  await onPage({ thread: READ, readAt: at(3), othersAt: [at(1), at(2), at(3)], askedAt: [] }, async ({ ev, reach, show, settled }) => {
    await reach((p) => p.messages === 3);
    await ev('window.scrollTo(0, 0)');
    await ev(`window.arrive(${JSON.stringify(asked(20))}, { askedAt: ['${at(19)}'] })`);
    await settled();
    assert.equal((await reach((p) => p.count === '1 new message')).count, '1 new message');
    await show(line(at(20)));
    assert.equal((await reach((p) => p.count === null)).count, null);
  });
});

test('a question arriving in view never stays counted', options, async () => {
  await onPage({ thread: [{ ts: at(1), who: 'claude', text: 'One' }], readAt: at(1), othersAt: [at(1)], askedAt: [] }, async ({ ev, reach, settled }) => {
    await reach((p) => p.messages === 1);
    await ev(`window.arrive({ ts: '${at(10)}', who: 'claude', text: 'Two' }, { othersAt: ['${at(10)}'] })`);
    await ev(`window.arrive(${JSON.stringify(asked(20))}, { askedAt: ['${at(19)}'] })`);
    await settled();
    assert.equal((await reach((p) => p.count === null)).count, null);
  });
});

for (const lane of ['todo', 'review']) {
  test(`a task in ${lane} closed before its new messages showed still reads them once it is opened again`, options, async () => {
    const thread = [...READ, message(4, 'Four'), message(5, 'Five')];
    await onPage({ thread, lane, readAt: at(3), othersAt: [1, 2, 3, 4, 5].map(at), askedAt: [] }, async ({ ev, reach, show, settled }) => {
      await reach((p) => p.watched.length === 2);
      await ev('window.scrollTo(0, 0)');
      await settled();
      for (const open of [false, true]) {
        await ev("document.querySelector('details.item > summary').click()");
        await ev(untilInPage(`document.querySelector('details.item').open === ${open}`, "'the fold never moved'"));
        await settled();
      }
      assert.equal((await reach((p) => p.count === '2 new messages')).count, '2 new messages');
      await show(line(at(4)));
      await show(line(at(5)));
      assert.equal((await reach((p) => p.count === null)).count, null);
    });
  });
}

// A message many screens high once the reader opens it (ui.js clamped), opened while still below the fold.
const tall = (minute) => ({ ts: at(minute), who: 'claude', text: Array.from({ length: 4 }, () => long('Four')).join('\n\n') });
const oneTall = { thread: [...READ, tall(4)], readAt: at(3), othersAt: [1, 2, 3, 4].map(at), askedAt: [] };
async function openTall({ ev, reach, settled }) {
  assert.equal((await reach((p) => p.watched.length === 1)).count, '1 new message');
  await ev(untilInPage(`(() => { const more = document.querySelector('${line(at(4))} .clamp.overflows [data-clamp-toggle]'); more?.click(); return Boolean(more); })()`, "'no more button'"));
  await settled();
  const [high, screen] = await ev(`[document.querySelector('${line(at(4))}').getBoundingClientRect().height, innerHeight]`);
  assert.ok(high > screen * 1.5, `${high} is no taller than the screen`);
}

test("on a desktop a message taller than the board's column counts as read once it fills the column", options, async () => {
  await onPage(oneTall, async (page) => {
    await openTall(page);
    await page.show(line(at(4)));
    assert.equal((await page.reach((p) => p.count === null)).count, null);
  }, { width: 1280, height: 800 });
});

test('a message taller than the screen counts as read though the scroll stops 4px short of filling it', options, async () => {
  await onPage(oneTall, async (page) => {
    const { ev, reach, settled } = page;
    await openTall(page);
    await ev('window.scrollTo(0, 0)');
    await settled();
    await ev(`window.scrollBy(0, document.querySelector('${line(at(4))}').getBoundingClientRect().top - 4)`);
    await settled();
    assert.equal((await reach((p) => p.count === null)).count, null);
  });
});

test("opening a task draws the unread question's line even with more than 3 messages after it", options, async () => {
  const thread = [...READ, asked(10), ...[11, 12, 13, 14].map((m) => ({ ts: at(m), who: 'claude', text: `At ${m}` }))];
  const times = [1, 2, 3, 11, 12, 13, 14].map(at);
  await onPage({ thread, readAt: at(3), othersAt: times, askedAt: [at(9)] }, async ({ reach }) => {
    const page = await reach((p) => p.watched.length === 5);
    assert.deepEqual(page.watched, [10, 11, 12, 13, 14].map(at));
  });
});
