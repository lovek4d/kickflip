// [The prototype selector is a pill you can drag](../docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md)
// The real viewer (prototype.html) and its stage in headless Chrome, over a board the test answers itself, driven with
// real touches on a phone, framed in a reader sheet as the board frames it, and with a real mouse on a desktop, alone in
// the tab. With KICKFLIP_SHOTS naming a folder, each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { untilInPage } from '../shared/page-wait.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { appLinks } from './prototype-page.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
// Whether dark: what these tests check is the same in both, so dark is only for the pictures.
const DARK = shots ? [false, true] : [false];
const FOLDERS = ['./public/', '../shared/', '../starter/public/'].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
const NAMES = { A: 'Glass', B: 'Solid', C: 'A dock with a very long name that has to wrap on to a second line to be read whole', D: 'Compact', E: 'Thumbnails' };

// What each viewer's board answers, by the first part of its URL's path: its one question and that question's draft, and
// what the page saved. One of its own, so the save a closing tab sends reaches no later viewer.
const boards = new Map();
const pageOf = (template, options, stageKind = 'framed') => {
  const app = appLinks();
  const data = { topic: 'pill', title: 'Pill', options: options.map((key) => ({ key, label: NAMES[key], src: `prototypes/pill/${key}.js`, file: `prototypes/pill/${key}.js` })) };
  return fs.readFileSync(new URL(`./public/${template}`, import.meta.url), 'utf8').replace('{{appStyles}}', app.appStyles).replace('{{appScripts}}', app.appScripts).replace('{{stageKind}}', stageKind)
    .replace('{{prototypeTitle}}', 'Pill').replace('{{prototypeHeader}}', '<header class="top"><a class="back" href="./">Back</a></header>').replace('{{prototypeData}}', JSON.stringify(data));
};
// A dark design, B light: a long page of buttons. Each tells the viewer of the touches and keys that reach it.
const optionSource = (key) => `export const render = (stage, kit) => {
  for (const type of ['touchend', 'keydown']) kit.on(document, type, (e) => parent.postMessage({ heard: e.key || e.type }, '*'));
  stage.innerHTML = '<div style="padding:16px;background:${key === 'A' ? '#0d1420;color:#eaf0fa' : '#f4f5f2;color:#1c211d'}">' + Array.from({ length: 40 }, (_, i) => '<p><button type="button">Walk ' + i + '</button> along the river and back</p>').join('') + '</div>';
};`;
// Runs in every page before its own scripts. In the viewer, window.first says how the design's frame joined it: frames, how
// many animation frames had passed since the pill was drawn, and pill and top, the HTML each had by then. window.designLoaded
// is true once that frame has loaded, before which a swipe on it is lost.
const FIRST_PAINT = `if (location.pathname.endsWith('/prototype-pill.html')) {
  let n = 0; let drawn = null;
  const count = () => { n++; requestAnimationFrame(count); }; requestAnimationFrame(count);
  new MutationObserver(() => {
    const pill = document.querySelector('.ps-pill');
    if (drawn === null && pill?.firstChild) drawn = n;
    if (!window.first && document.querySelector('.kit-frame')) window.first = { frames: n - drawn, pill: pill.innerHTML, top: document.querySelector('.ps-top').innerHTML };
  }).observe(document, { childList: true, subtree: true });
  document.addEventListener('load', (e) => { if (e.target.className === 'kit-frame') window.designLoaded = true; }, true);
}`;
// The board's page: the reader sheet, which a touch drags to dismiss, framing the viewer over a page that can scroll, with
// its own board on the frame, as app-reader.js framePage puts it there.
const sheetPage = (query) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${appLinks().appStyles}</head><body>
<div style="height:3000px">the board</div>${appLinks().appScripts.replace(/<script src="(?!ui|draft-box|app-sends|draft-sends)[^"]*"><\/script>\n?/g, '')}
<dialog class="sheet reader-sheet reader-page" style="animation:none"><div class="reader-body"><iframe class="reader-frame"></iframe></div></dialog>
<script>const s = document.querySelector('dialog'); s.addEventListener('reader-leave', (e) => { window.left = e.detail; });
BoardUI.swipeToDismiss(s); s.showModal(); document.documentElement.scrollTop = 500;
const site = { root: new URL('.', location.href).href.replace(/\\/$/, ''), url: (p) => new URL(p, location.href).href };
BoardUI.questionDrafts.use(site);
fetch('api/board').then((r) => r.json()).then((b) => {
  window.board = b;
  BoardUI.questionDrafts.take(b.drafts);
  const frame = document.querySelector('iframe');
  frame.pillBoard = BoardUI.pillBoard(site, { board: () => window.board, landed: () => true });
  frame.src = 'prototype-pill.html?${query}';
});</script></body></html>`;

/** @type {http.Server} */
let server;
let base = '';
before(async () => {
  server = http.createServer(async (req, res) => {
    const asked = new URL(req.url || '/', 'http://x');
    const [, id, rest] = /^\/(\d+)(\/.*)$/.exec(asked.pathname) || [null, '', asked.pathname];
    const board = boards.get(id);
    const url = { pathname: rest, searchParams: asked.searchParams };
    const send = (type, body) => { res.setHeader('content-type', type); res.end(body); };
    const options = (url.searchParams.get('options') || 'A').split('');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const sent = JSON.parse(body);
      if (url.pathname === '/api/drafts') {
        const kept = { ...sent, at: new Date().toISOString() };
        // The design last shown is a draft of its own, beside the question's.
        if (sent.id.startsWith('q:')) { board.saves.push(sent); board.heard(sent); board.draft = kept; }
        send('application/json', JSON.stringify(kept));
        return;
      }
      board.posts.push([url.pathname, sent]);
      send('application/json', '{}');
      return;
    }
    if (url.pathname === '/api/board') {
      const q = board.question;
      if (/prototype-pill\.html/.test(req.headers.referer || '')) board.asked++;
      await board.held;
      send('application/json', JSON.stringify({ owner: q ? [q] : [], drafts: board.draft ? { 'q:q1': board.draft } : {}, ownerTopics: [{ id: 'item:w/A1', questions: ['q1'] }], items: [{ key: 'w/A1', ref: 'INT-1', questions: { topic: 'item:w/A1' } }] }));
      return;
    }
    if (url.pathname === '/sheet.html') { send('text/html', sheetPage(url.searchParams)); return; }
    if (url.pathname === '/questions.html') { send('text/html', '<title>questions</title>'); return; }
    if (url.pathname === '/prototype-pill.html') { send('text/html', pageOf('prototype.html', options)); return; }
    const stageKind = { '/prototype-pill.stage.html': 'framed', '/prototype-pill.demo': 'demo' }[url.pathname];
    if (stageKind) { res.setHeader('content-security-policy', 'sandbox allow-scripts'); send('text/html', pageOf('prototype-stage.html', Object.keys(NAMES), stageKind)); return; }
    const option = /^\/prototypes\/pill\/(\w)\.js$/.exec(url.pathname)?.[1];
    if (option) { res.setHeader('access-control-allow-origin', 'null'); send('text/javascript', optionSource(option)); return; }
    const file = FOLDERS.map((dir) => path.join(dir, path.basename(url.pathname))).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404).end(); return; }
    send({ '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', () => ok(null)); });
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const question = (options, more = {}) => ({ id: 'q1', topic: 'item:w/A1', state: 'open', question: 'Which style?', answers: [], options: options.split('').map((id) => ({ id, label: NAMES[id] })), ...more });

// Runs fn with the viewer open on options (a string of keys), framed in the reader sheet and touched on a phone, alone and
// clicked on a desktop. asks: whether its URL names the question. held: a promise the board's answer waits for.
async function withViewer({ phone, options, dark = false, more = {}, draft = null, asks = true, held = null, width = phone ? 390 : 1280, height = phone ? 844 : 800 }, fn) {
  const id = String(boards.size + 1);
  const board = { question: question(options, more), draft: draft && { id: 'q:q1', files: [], at: '2026-12-24T10:00:00.000Z', ...draft }, saves: [], posts: [], asked: 0, held, heard: (_sent) => {} };
  boards.set(id, board);
  // The first save with these words, already made or to come: the page saves by itself after a pause.
  const saved = (words) => new Promise((ok) => {
    const made = board.saves.find((sent) => sent.text === words);
    if (made) ok(made); else board.heard = (sent) => { if (sent.text === words) ok(sent); };
  });
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    // The viewer's window, from the page the tab shows.
    const VIEW = phone ? 'document.querySelector("iframe.reader-frame").contentWindow' : 'window';
    // An expression in the viewer: $(selector) finds an element of it, box(selector) its place on the tab's screen.
    const inViewer = (expression) => `(() => { const view = ${VIEW}; const doc = view.document; const $ = (s) => doc.querySelector(s); const down = view.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const box = (s) => { const r = $(s).getBoundingClientRect(); return { x: r.left + down.left, y: r.top + down.top, w: r.width, h: r.height }; }; return (${expression}); })()`;
    const at = (expression) => ev(inViewer(expression));
    // Returns in the first frame the expression is truthy in the viewer, and fails once the wait runs out.
    const seen = async (expression, what) => assert.ok(await ev(untilInPage(`Boolean(${inViewer(expression)})`, 'false')), what);
    const loaded = () => new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
    const size = (w, h) => tab.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: phone });
    // Returns once what the page last changed is drawn. Chrome sends a press or a move to the page or to the design's frame
    // by the last picture it drew, and only a screenshot waits for that picture: a page's animation frame runs before it.
    const settle = () => tab.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 1 });
    await size(width, height);
    if (phone) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await tab.cdp('Page.enable');
    await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: FIRST_PAINT });
    const opened = loaded();
    await tab.cdp('Page.navigate', { url: `${base}/${id}/${phone ? 'sheet' : 'prototype-pill'}.html?${asks ? 'q=q1&' : ''}options=${options}` });
    await opened;
    // Shown with its design, and with its question here, unless the board's answer is held: the pencil can be tapped, or
    // a letter shows what was sent.
    await seen(`$('.ps-switch') && view.designLoaded && (${!asks || Boolean(held)} || $('[data-ps="note"]:enabled, .ps-mark'))`, 'the viewer showed its pill');
    await settle();
    let clock = Date.now() / 1000;
    // One finger or the mouse, down at from, through each of the points, and up. Touches carry their own times, so a busy
    // host can't space them unevenly.
    const stroke = async (from, ...points) => {
      await follow(from, points.flatMap((p, i) => { const last = points[i - 1] || from; return Array.from({ length: 8 }, (_, n) => ({ x: last.x + ((p.x - last.x) * (n + 1)) / 8, y: last.y + ((p.y - last.y) * (n + 1)) / 8 })); }));
    };
    const follow = async (from, steps) => {
      const end = steps.at(-1) || from;
      if (phone) {
        const touch = (type, touchPoints) => tab.cdp('Input.dispatchTouchEvent', { type, timestamp: clock += 0.02, touchPoints });
        await touch('touchStart', [{ ...from, id: 1 }]);
        for (const p of steps) await touch('touchMove', [{ ...p, id: 1 }]);
        clock += 0.1;
        await touch('touchEnd', []);
      } else {
        const mouse = (type, p) => tab.cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        // A mouse is over what it presses before it presses it.
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
        await settle();
        await mouse('mousePressed', from);
        for (const p of steps) await mouse('mouseMoved', p);
        await mouse('mouseReleased', end);
      }
    };
    const press = async (...points) => { await stroke(points[0], ...points.slice(1)); await settle(); };
    // A drag so fast that its first move is already at the end.
    const flick = async (from, to) => { await follow(from, [to]); await settle(); };
    const middle = async (selector) => { const b = await at(`box(${JSON.stringify(selector)})`); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
    const tap = async (selector) => press(await middle(selector));
    const key = async (name, code) => {
      const text = { ' ': ' ', Enter: '\r' }[name];
      for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code, ...(text && type === 'keyDown' ? { text } : {}) });
      await settle();
    };
    const type = async (words) => { await tab.cdp('Input.insertText', { text: words }); await settle(); };
    const shot = async (name) => {
      if (!shots) return;
      await at('Promise.all(doc.getAnimations().map((a) => a.finished)).then(() => null)');
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${width}-${dark ? 'dark' : 'light'}-${name}.png`), Buffer.from(data, 'base64'));
    };
    await fn({ board, ev, at, tap, press, flick, middle, key, type, shot, size, settle, phone, width, height,
      option: () => at('new URL(view.location.href).searchParams.get("variant")'),
      on: (act) => at(`$('[data-ps="${act}"]').classList.contains('ps-on')`),
      noteOpen: () => at(`!$('.ps-note').hidden`),
      saved, seen, loaded, stroke,
      // Where the page has gone: the URL the sheet was handed, or the page the tab now shows.
      left: () => ev(phone ? 'window.left || null' : 'location.pathname.endsWith("questions.html") ? location.href : null'),
      // Taps the check and waits for the page to go.
      goBack: async () => { const from = await middle(CHECK); const went = phone ? null : loaded(); await stroke(from); await (went ?? ev(`new Promise((ok) => { if (window.left) ok(); else document.querySelector('dialog').addEventListener('reader-leave', () => ok()); })`)); } });
  } finally { await tab.close(); }
}

const NOTE = '[data-ps="note"]';
const CHECK = '[data-ps="check"]';
// The pill's letter: the viewer's page carries data-option too, for the design on screen.
const letter = (k) => `.ps-seg[data-option="${k}"]`;
const inside = (box, { width, height }) => box.x >= 0 && box.y >= 0 && box.x + box.w <= width && box.y + box.h <= height;

for (const phone of [true, false]) {
  const where = phone ? 'on a phone, in the reader sheet,' : 'on a desktop';

  test(`${where} the check picks the design on screen and goes back with the pick and note saved and nothing sent`, { skip: !chromeInstalled }, async () => {
    await withViewer({ phone, options: 'ABC' }, async (v) => {
      await v.shot('start');
      await v.tap(letter('B'));
      assert.equal(await v.option(), 'B');
      await v.tap(NOTE);
      assert.equal(await v.at(`doc.activeElement === $('.ps-text')`), true, 'the note takes the focus');
      await v.type('Bigger');
      assert.equal(await v.on('note'), true, 'the pencil fills');
      assert.ok(inside(await v.at(`box('.ps-note')`), v), 'the note is whole on the screen');
      await v.shot('note');
      await v.at(`$('.ps-text').select()`);
      await v.key('Backspace', 8);
      assert.equal(await v.on('note'), false, 'an emptied note clears it');
      await v.type('Keep the streak');
      const save = v.saved('Keep the streak');
      await v.goBack();
      assert.match(await v.left(), /questions\.html#q1$/);
      assert.equal((await save).choice, 'B', 'the note is saved with the pick');
      assert.deepEqual(v.board.posts, [], 'nothing is sent');
    });
  });

  test(`${where} the picked design's check and letter are green, and another design shows the letter alone`, { skip: !chromeInstalled }, async () => {
    for (const dark of DARK) {
      await withViewer({ phone, options: 'ABC', dark, draft: { text: '', choice: 'A' } }, async (v) => {
        const [check, mark, green] = await v.at(`((probe) => { probe.style.color = 'var(--color-success)'; doc.body.append(probe); const got = [$('${CHECK}'), $('${letter('A')} .ps-mark'), probe].map((e) => view.getComputedStyle(e).color); probe.remove(); return got; })(doc.createElement('i'))`);
        assert.deepEqual([check, mark], [green, green]);
        await v.shot('picked');
        await v.tap(letter('B'));
        assert.deepEqual(await v.at(`[$('${letter('A')} .ps-mark') !== null, $('${letter('B')} .ps-mark') !== null, $('${CHECK}').classList.contains('ps-picked')]`), [true, false, false]);
        await v.shot('picked-another');
      });
    }
  });

  test(`${where} the pill drags by every part of it, which never taps it, and stays whole on the screen`, { skip: !chromeInstalled }, async () => {
    await withViewer({ phone, options: 'ABC', draft: { text: 'Kept', choice: 'A' } }, async (v) => {
      const before = await v.ev('document.documentElement.scrollTop');
      let y = 0;
      for (const part of ['.ps-name', letter('B'), NOTE, CHECK]) {
        const from = await v.middle(part);
        const was = await v.at(`box('.ps-pill')`);
        const by = { x: y % 2 ? 40 : -40, y: y % 2 ? 90 : -90 };
        y++;
        await v.press(from, { x: from.x + by.x, y: from.y + by.y });
        const is = await v.at(`box('.ps-pill')`);
        assert.ok(Math.abs(is.y - was.y - by.y) <= 1, `${part} moved the pill by ${is.y - was.y}, not ${by.y}`);
        assert.deepEqual([await v.option(), await v.noteOpen(), await v.left(), v.board.saves], ['A', false, null, []], `a drag from ${part} taps nothing`);
      }
      // A tap after a drag still taps.
      await v.tap(letter('B'));
      assert.equal(await v.option(), 'B');
      const high = v.phone ? 60 : 1;
      for (const corner of [{ x: 1, y: high }, { x: v.width - 1, y: high }, { x: v.width - 1, y: v.height - 1 }, { x: 1, y: v.height - 1 }]) {
        await v.press(await v.middle('.ps-name'), corner);
        assert.ok(inside(await v.at(`box('.ps-pill')`), v), `whole at ${corner.x}, ${corner.y}`);
        assert.ok(await v.at(`box('.ps-name').y < box('.ps-row').y`), `the name is above the letters at ${corner.x}, ${corner.y}`);
      }
      assert.equal(await v.ev('document.documentElement.scrollTop'), before, 'the page behind stays');
      if (v.phone) assert.equal(await v.ev(`document.querySelector('dialog').style.transform`), '', 'the sheet stays');
    });
  });

  test(`${where} a moved pill keeps its place through a switch and a resize, and its note opens on the side with room`, { skip: !chromeInstalled }, async () => {
    await withViewer({ phone, options: 'ABC' }, async (v) => {
      // At the bottom and in the top half, a name that wraps grows the pill upward from letters that stay.
      for (const y of [null, 200]) {
        const from = await v.middle('.ps-name');
        if (y) await v.press(from, { x: from.x, y });
        const letters = await v.at(`box('.ps-segs')`);
        const short = await v.at(`box('.ps-pill')`);
        await v.tap(letter('C'));
        // A line's height is a fraction of a pixel, and the pill's place whole ones.
        assert.ok(Math.abs((await v.at(`box('.ps-segs')`)).y - letters.y) < 1, 'the letters stay under a name that wraps');
        assert.ok((await v.at(`box('.ps-pill')`)).y < short.y);
        await v.tap(letter('A'));
      }
      // With no room above, it moves down, and back up with the short name.
      const from = await v.middle('.ps-name');
      await v.press(from, { x: from.x, y: 0 });
      const top = await v.at(`box('.ps-pill')`);
      await v.tap(letter('C'));
      const long = await v.at(`box('.ps-pill')`);
      assert.deepEqual([long.y, long.h > top.h], [top.y, true]);
      await v.tap(letter('A'));
      assert.deepEqual(await v.at(`box('.ps-pill')`), top);
      await v.tap(NOTE);
      const [pill, note] = [await v.at(`box('.ps-pill')`), await v.at(`box('.ps-note')`)];
      assert.ok(note.y >= pill.y + pill.h, 'the note opens below a pill at the top');
      await v.shot('top');
      await v.tap(NOTE);
      const turned = phone ? { width: 844, height: 390 } : { width: 700, height: 500 };
      await v.size(turned.width, turned.height);
      await v.seen(`innerWidth === ${turned.width} && ((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= ${turned.width} && b.y + b.h <= ${turned.height})(box('.ps-pill'))`, 'the pill is whole after the resize');
    });
  });
}

test('on a desktop a drag whose first move is already past the pill, over the design, still moves it, and the design has the mouse after', { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: false, options: 'ABC' }, async (v) => {
    for (const [part, by] of /** @type {[string, number][]} */ ([['.ps-name', -400], [CHECK, 300]])) {
      const from = await v.middle(part);
      const was = await v.at(`box('.ps-pill')`);
      await v.flick(from, { x: from.x, y: from.y + by });
      assert.equal((await v.at(`box('.ps-pill')`)).y, was.y + by, `from ${part}`);
      assert.equal(await v.left(), null, 'a drag taps nothing');
    }
    await v.tap(NOTE);
    await v.press({ x: 200, y: 300 });
    await v.seen(`$('.ps-note').hidden`, 'a click on the design reached it, which closes the note');
  });
});

for (const [options, phone] of /** @type {[string, boolean][]} */ ([['A', true], ['AB', true], ['ABCDE', true], ['A', false], ['ABCDE', false]])) {
  test(`${options.length} option(s) at ${phone ? 390 : 1280}px: whole on the screen, nothing cut, each target 44px or more`, { skip: !chromeInstalled }, async () => {
    for (const dark of DARK) {
      await withViewer({ phone, options, dark, draft: { text: '', choice: options.at(-1) } }, async (v) => {
        const last = options.at(-1);
        if (options.length > 1) await v.tap(letter(last));
        await v.shot(`${options.length}-options`);
        const got = await v.at(`({ pill: box('.ps-pill'), sideways: [...doc.querySelectorAll('.ps-pill, .ps-pill *')].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1 && !e.matches('button, svg, svg *')).map((e) => e.className),
          small: [...doc.querySelectorAll('.ps-pill button')].filter((b) => b.offsetWidth < 44 || b.offsetHeight < 44).length, acts: [...doc.querySelectorAll('.ps-pill button')].map((b) => b.dataset.option || b.dataset.ps),
          page: doc.documentElement.scrollWidth - view.innerWidth })`);
        assert.ok(inside(got.pill, v), JSON.stringify(got.pill));
        assert.deepEqual([got.sideways, got.small, got.page], [[], 0, 0]);
        assert.deepEqual(got.acts, [...(options.length > 1 ? options : ''), 'demo', 'note', 'check']);
        assert.equal(await v.at(`$('${CHECK}').classList.contains('ps-picked')`), true);
      });
    }
  });
}

// Chrome raises no keyboard here, so the outermost page's visual viewport is given what one, or a zoom, would leave it.
const show = (v, view) => v.ev(`for (const [k, value] of Object.entries({ ...${JSON.stringify(view)}, pageLeft: scrollX + ${view.offsetLeft}, pageTop: scrollY + ${view.offsetTop} })) Object.defineProperty(visualViewport, k, { value, configurable: true }); visualViewport.dispatchEvent(new Event('resize')); 0`);
// The keyboard up on an iPhone, the view slid down the page: the outermost page's client rects are measured from the top
// of what is in view and its scrollY moves with the view, so what the owner sees is 0 to height in those rects.
const slideAsAnIPhone = (v, slid, height) => v.ev(`(() => {
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { const r = real.call(this); return new DOMRect(r.x, r.y - ${slid}, r.width, r.height); };
  const page = scrollY + ${slid};
  Object.defineProperty(window, 'scrollY', { get: () => page, configurable: true });
  for (const [k, value] of Object.entries({ offsetLeft: 0, offsetTop: ${slid}, pageLeft: scrollX, pageTop: page, width: innerWidth, height: ${height} })) Object.defineProperty(visualViewport, k, { value, configurable: true });
  visualViewport.dispatchEvent(new Event('resize'));
  return 0;
})()`);
const WHOLE = { offsetLeft: 0, offsetTop: 0, width: 390, height: 844 };
const holds = (view, box) => box.x >= view.offsetLeft && box.y >= view.offsetTop && box.x + box.w <= view.offsetLeft + view.width && box.y + box.h <= view.offsetTop + view.height;

test('the pill and the note stay above the keyboard, and in the part a zoom shows, whether or not the note is typed in, and the pill goes back after', { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: true, options: 'AB' }, async (v) => {
    const rest = await v.at(`box('.ps-pill')`);
    await v.tap(NOTE);
    const keyboard = { ...WHOLE, height: 450 };
    await show(v, keyboard);
    const [pill, note] = [await v.at(`box('.ps-pill')`), await v.at(`box('.ps-note')`)];
    assert.ok(holds(keyboard, pill) && holds(keyboard, note) && note.y + note.h <= pill.y, JSON.stringify({ pill, note }));
    await v.tap(NOTE);
    const zoom = { offsetLeft: 120, offsetTop: 150, width: 260, height: 400 };
    await show(v, zoom);
    const zoomed = await v.at(`box('.ps-pill')`);
    assert.ok(holds(zoom, zoomed), JSON.stringify(zoomed));
    await show(v, WHOLE);
    assert.deepEqual(await v.at(`box('.ps-pill')`), rest);
  });
});

for (const framed of [true, false]) {
  test(`on an iPhone with the keyboard up and the view slid, ${framed ? 'in the reader sheet' : 'alone in the tab'}, the pill and the note stay whole, the pill at the bottom or the top`, { skip: !chromeInstalled }, async () => {
    for (const slid of [120, 336]) {
      for (const where of ['bottom', 'top']) {
        await withViewer({ phone: framed, options: 'AB', width: 390, height: 844 }, async (v) => {
          if (where === 'top') { const from = await v.middle('.ps-name'); await v.press(from, { x: from.x, y: 60 }); }
          await v.tap(NOTE);
          await slideAsAnIPhone(v, slid, 508);
          const [pill, note] = [await v.at(`box('.ps-pill')`), await v.at(`box('.ps-note')`)];
          const seen = { offsetLeft: 0, offsetTop: 0, width: 390, height: 508 };
          assert.ok(holds(seen, pill) && holds(seen, note), `slid ${slid}, ${where}: ${JSON.stringify({ pill, note })}`);
        });
      }
    }
  });
}

test('in a Home Screen app whose view still reads short once the keyboard has closed, the pill goes down to the foot of the screen', { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: false, options: 'AB', width: 390, height: 844 }, async (v) => {
    await v.ev(`Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true }); 0`);
    await show(v, { ...WHOLE, height: 844 - 68 });
    await v.press(await v.middle('.ps-name'), { x: 195, y: 843 });
    const pill = await v.at(`box('.ps-pill')`);
    assert.ok(pill.y + pill.h > 844 - 68 && pill.y + pill.h <= 844, JSON.stringify(pill));
  });
});

test('in a frame larger than what shows of it, and scrolled, the pill is whole where the owner sees it, as it loads, scrolls and is dragged to each edge', { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: true, options: 'AB' }, async (v) => {
    const cut = async () => v.ev(`(() => { const r = document.querySelector('.reader-body').getBoundingClientRect(); return { offsetLeft: r.left, offsetTop: r.top, width: r.width, height: Math.min(r.bottom, innerHeight) - r.top }; })()`);
    const whole = async (what) => { const [box, view] = [await v.at(`box('.ps-pill')`), await cut()]; assert.ok(holds(view, box), `${what}: ${JSON.stringify({ box, view })}`); };
    // The page from before the reload has the pill and the width too, until the new one takes its place.
    await v.ev(`document.querySelector('.reader-body').style.display = 'block'; document.querySelector('iframe').style.cssText = 'width:700px;height:1600px'; const { contentWindow } = document.querySelector('iframe'); contentWindow.beforeReload = true; contentWindow.location.reload(); 0`);
    await v.seen(`!view.beforeReload && view.innerWidth === 700 && $('.ps-pill')?.firstChild && $('.kit-frame')`, 'it loaded again in the larger frame');
    await v.settle();
    await whole('on load');
    await v.ev(`document.querySelector('.reader-body').scrollTo(250, 600); 0`);
    await v.settle();
    await v.settle();
    await whole('scrolled');
    for (const to of [{ x: 1, y: 400 }, { x: 389, y: 400 }, { x: 195, y: 70 }, { x: 195, y: 843 }]) {
      await v.press(await v.middle('.ps-name'), to);
      await whole(`dragged to ${to.x}, ${to.y}`);
    }
  });
});

test("the pill is in place while the sheet still slides in, and a swipe that moves the sheet moves the pill only with it", { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: true, options: 'AB' }, async (v) => {
    const place = () => v.at(`$('.ps-pill').style.cssText`);
    const rest = await place();
    await v.ev(`document.querySelector('dialog').style.transform = 'translateY(500px)'; visualViewport.dispatchEvent(new Event('resize')); 0`);
    assert.equal(await place(), rest);
  });
});

for (const phone of [true, false]) {
  test(`${phone ? 'in the reader sheet' : 'alone in the tab'} the pill and the ✕ paint before the design's frame joins the page${phone ? ', whole, with nothing fetched' : ''}`, { skip: !chromeInstalled }, async () => {
    await withViewer({ phone, options: 'AB', draft: { text: 'Kept', choice: 'B' } }, async (v) => {
      const first = await v.at('view.first');
      assert.ok(first.frames >= 1, `the frame joined ${first.frames} animation frames after the pill`);
      assert.match(first.pill, /data-ps="note"[\s\S]*data-ps="check"/);
      assert.match(first.top, /aria-label="Close"/);
      if (!phone) return;
      assert.deepEqual(await v.at(`[$('.kit-frame').getAttribute('sandbox'), 'pillBoard' in $('.kit-frame')]`), ['allow-scripts', false], "the design gets none of the board's data");
      assert.match(first.pill, /Solid, picked[\s\S]*Note, written/);
      assert.equal(v.board.asked, 0);
    });
  });
}

test("alone in the tab, with the board's answer held back, the pill and the design are there, nothing moves when it comes, and a tap before it writes nothing over the saved draft", { skip: !chromeInstalled }, async () => {
  let answer = () => {};
  const held = new Promise((ok) => { answer = () => ok(null); });
  await withViewer({ phone: false, options: 'AB', draft: { text: 'Kept', choice: 'B' }, held }, async (v) => {
    const places = () => v.at(`[...doc.querySelectorAll('.ps-pill, .ps-pill button, .ps-close')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })`);
    const before = await places();
    await v.tap(NOTE);
    assert.equal(await v.noteOpen(), false);
    answer();
    await v.seen(`$('.ps-mark') && $('[data-ps="note"]:enabled')`, 'the answer came');
    assert.deepEqual(await places(), before);
    assert.deepEqual([await v.on('note'), await v.at(`$('.ps-text').value`), v.board.saves], [true, 'Kept', []]);
  });
});

test('on an answered question the pill only looks, and the check goes back', { skip: !chromeInstalled }, async () => {
  const more = { state: 'answered', answers: [{ ts: '2026-12-24T09:00:00Z', choice: 'B', note: 'Sent words' }] };
  await withViewer({ phone: true, options: 'AB', more }, async (v) => {
    await v.shot('answered');
    await v.tap(NOTE);
    assert.deepEqual(await v.at(`[$('.ps-text').value, $('.ps-text').readOnly]`), ['Sent words', true]);
    await v.goBack();
    assert.match(await v.left(), /questions\.html#q1$/);
    assert.deepEqual([v.board.saves, v.board.posts], [[], []]);
  });
});

// docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md
const DEMO = '[data-ps="demo"]';
test('a shown prototype, one option with no question, has a pill of the full screen button alone', { skip: !chromeInstalled }, async () => {
  for (const phone of [true, false]) {
    await withViewer({ phone, options: 'A', asks: false }, async (v) => {
      await v.shot('shown');
      assert.deepEqual(await v.at(`[...doc.querySelectorAll('.ps-pill button')].map((b) => b.getAttribute('aria-label'))`), ['Open Glass full screen']);
      const pill = await v.at(`box('.ps-pill')`);
      assert.ok(inside(pill, v) && pill.w < 60, JSON.stringify(pill));
    });
  }
});

test('the full screen button leaves four options on one row at 390px, and at 320px three on one and four on two', { skip: !chromeInstalled }, async () => {
  for (const [width, options, stacked] of /** @type {[number, string, boolean][]} */ ([[390, 'ABDE', false], [320, 'ABD', false], [320, 'ABDE', true]])) {
    await withViewer({ phone: true, options, width }, async (v) => {
      await v.shot(`row-${options.length}`);
      const [pill, isStacked] = await v.at(`[box('.ps-pill'), $('.ps-pill').classList.contains('ps-stacked')]`);
      assert.ok(inside(pill, v), JSON.stringify(pill));
      assert.equal(isStacked, stacked, `${options.length} options at ${width}px, ${pill.w}px wide`);
    });
  }
});

for (const phone of [true, false]) {
  test(`${phone ? 'in the reader sheet' : 'alone in the tab'} the full screen button opens the option on screen as the whole window, walled off, with nothing written${phone ? '' : ', and back returns to that option'}`, { skip: !chromeInstalled }, async () => {
    await withViewer({ phone, options: 'AB', draft: { text: 'Kept', choice: 'A' } }, async (v) => {
      await v.tap(letter('B'));
      const entries = await v.ev('history.length');
      const from = await v.middle(DEMO);
      // A lock held keeps the page out of the browser's page cache, so back loads it anew.
      await v.ev(`(navigator.locks.request('held', () => new Promise(() => {})), true)`);
      const opened = v.loaded();
      // Not press, whose screenshot after the tap may never come from a page on its way out.
      await v.stroke(from);
      await opened;
      await v.ev('PrototypeKit.drawn');
      assert.match(await v.ev('location.href'), /\/prototype-pill\.demo\?variant=B$/);
      assert.deepEqual(await v.ev(`[self.origin, document.documentElement.dataset.option, document.querySelectorAll('.ps-pill, iframe').length, history.length]`), ['null', 'B', 0, entries + 1]);
      // What an option fixes to the bottom is at the screen's, not at the end of a long design.
      assert.equal(await v.ev(`(() => { const bar = document.createElement('div'); bar.style.cssText = 'position:fixed;bottom:0;height:10px'; document.getElementById('stage').append(bar); return innerHeight - bar.getBoundingClientRect().bottom; })()`), 0);
      assert.deepEqual([v.board.saves, v.board.posts], [[], []]);
      if (phone) return;
      await v.shot('demo');
      const back = v.loaded();
      await v.ev('(history.back(), true)');
      await back;
      assert.equal(await v.option(), 'B');
      assert.equal(await v.at(`$('.ps-seg[aria-pressed="true"]').dataset.option`), 'B');
    });
  });
}

test('the keyboard reaches every control: Space and Enter press it and keep it in focus, Escape closes the note onto the pencil, and arrows switch nothing',{ skip: !chromeInstalled }, async () => {
  await withViewer({ phone: false, options: 'AB' }, async (v) => {
    const focused = () => v.at('doc.activeElement.dataset.ps || doc.activeElement.className');
    await v.at(`$('${letter('B')}').focus()`);
    await v.key('Enter', 13);
    assert.deepEqual([await v.option(), await focused()], ['B', 'go']);
    await v.at(`$('${letter('A')}').focus()`);
    await v.key(' ', 32);
    assert.deepEqual([await v.option(), await focused()], ['A', 'go']);
    await v.key('Tab', 9);
    await v.key('Tab', 9);
    assert.equal(await focused(), 'demo');
    await v.key('Tab', 9);
    assert.equal(await focused(), 'note');
    await v.key(' ', 32);
    assert.deepEqual([await v.noteOpen(), await focused()], [true, 'ps-text']);
    await v.key('ArrowRight', 39);
    assert.equal(await v.option(), 'A', 'an arrow in the note moves its cursor');
    await v.key('Escape', 27);
    assert.deepEqual([await v.noteOpen(), await focused()], [false, 'note']);
    await v.key('ArrowRight', 39);
    assert.equal(await v.option(), 'A');
  });
});

// What the design has told the viewer of, from this call on.
const listen = (v) => v.at(`(view.heard = [], view.addEventListener('message', (e) => { if (e.data?.heard) view.heard.push(e.data.heard); }), 0)`);

// [Only the pill changes which prototype you see](../docs/adr/2026-12-31-1531-only-the-pill-changes-which-prototype-you-see.md)
test("the design's own taps, swipes and arrow keys reach it and switch nothing, the pill still switches, and a tap on the design closes the note", { skip: !chromeInstalled }, async () => {
  await withViewer({ phone: false, options: 'AB' }, async (v) => {
    await listen(v);
    await v.tap(NOTE);
    await v.press({ x: 640, y: 300 });
    await v.seen(`$('.ps-note').hidden`, 'the note closed');
    for (const [name, code] of /** @type {[string, number][]} */ ([['ArrowRight', 39], ['ArrowLeft', 37]])) {
      await v.key(name, code);
      await v.seen(`view.heard.includes('${name}')`, `${name} reached the design`);
      assert.equal(await v.option(), 'A', name);
    }
    await v.tap(letter('B'));
    assert.equal(await v.option(), 'B');
  });
  await withViewer({ phone: true, options: 'AB' }, async (v) => {
    await listen(v);
    await v.press({ x: 300, y: 300 }, { x: 150, y: 300 });
    await v.seen(`view.heard.includes('touchend')`, 'the swipe reached the design');
    assert.equal(await v.option(), 'A');
    await v.tap(letter('B'));
    assert.equal(await v.option(), 'B');
    // The pill is in the way of nothing around it.
    const pill = await v.at(`box('.ps-pill')`);
    assert.equal(await v.at(`doc.elementFromPoint(20, ${Math.round(pill.y)} - down.top - 40).className`), 'kit-frame');
  });
});

test('with reduced motion the highlight does not slide', () => {
  const css = fs.readFileSync(new URL('./public/prototype-switcher.js', import.meta.url), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ps-glide \{ transition:none; \} \}/);
});
