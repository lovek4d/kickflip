// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
// The real board scripts and stylesheets in headless Chrome over a stub server that answers each send when the test says
// so: what each tap's mark looks like, takes for a finger and does while it saves, retries and is refused, two taps on
// one task, and that the page stays where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));

// The board's scripts in app.html's order, but the shell, which the page mounts the board in place of, and attach.js,
// whose uploads the page stubs.
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

// Runs in the page: mounts board-a over a stub server and leaves T, the steps the tests drive.
function scenario() {
  const win = /** @type {any} */ (window);
  const card = (id, lane, extra = {}) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [],
    bumpable: true, holdable: true, finishable: true, reviewers: [], extraReviewers: [], review: {}, sortAt: '2026-10-01T00:00:00.000Z', laneSince: '2026-10-01T00:00:00.000Z', ...extra });
  const pr = (number) => ({ url: `https://github.com/o/r/pull/${number}`, number, status: 'open', state: 'OPEN', checks: { state: 'pass' } });
  let items = [
    card('reviewed', 'review', { prs: [pr(3)], pr: pr(3) }), card('done', 'review'),
    card('merge', 'review', { prs: [pr(1), pr(2)], pr: pr(1), action: { kind: 'merge', url: '#selectedCard=w%2Fmerge', label: 'Merge' }, next: 'Merge' }), card('reopen', 'done', { bumpable: false, finishable: false, holdable: false }),
    card('start', 'todo', { action: { kind: 'implement', url: '#selectedCard=w%2Fstart', label: 'Start' }, next: 'Start' }), card('cancel', 'todo', { staging: true }), card('block', 'todo'),
    card('unblock', 'todo', { ownerBlock: { until: null }, blocked: true, footer: [{ kind: 'owner-block', until: null }] }),
    card('person', 'todo'), card('bump', 'todo'), card('unbump', 'todo', { bumpedAt: '2026-10-02T00:00:00.000Z' }), card('bell', 'todo'), card('unbell', 'todo', { remindWhen: 'done' }),
    card('tag', 'todo'), card('untag', 'todo', { tags: ['ui'] }),
    ...Array.from({ length: 60 }, (_, i) => card(`t${i}`, 'todo')),
  ].map((it, order) => ({ ...it, order }));
  let version = 1;
  let made = Date.now();
  const board = () => ({ title: 'A', version, generatedAt: new Date(made++).toISOString(), items: items.toSorted(win.BoardUI.laneOrder), files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, tags: ['ui'], reviewers: [{ id: 'rz', name: 'Zoe' }], holdChoices: [] });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (url) => {
    const p = new URL(String(url), location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  // What the board makes of each send it takes.
  const TAKES = {
    'card-done': () => ({ lane: 'done', phase: 'closed', action: null, next: null }),
    'card-reopen': () => ({ lane: 'review', phase: null }),
    'card-cancel': () => ({ staging: false }),
    'card-hold': (d) => (d.hold ? { ownerBlock: { until: null }, blocked: true, footer: [{ kind: 'owner-block', until: null }] } : { ownerBlock: null, blocked: false, footer: [] }),
    'card-bump': () => ({ bumpedAt: new Date().toISOString() }),
    'card-unbump': () => ({ bumpedAt: null }),
    'card-bell': (d) => ({ bell: d.on, remindWhen: null }),
    'card-tag': (d) => ({ tags: d.on ? [d.tag] : [] }),
    'card-reviewer': (d) => (d.on ? { reviewers: ['Zoe'], extraReviewers: [{ id: 'rz', name: 'Zoe' }] } : { reviewers: [], extraReviewers: [] }),
    'card-merge': () => ({ merging: true, action: null, next: null }),
    'item-message': (d) => (d.intent === 'build' ? { staging: true, action: null, next: null } : {}),
  };
  /** @type {{kind: string, data: any, ok: Function, no: Function, open: boolean}[]} */
  const posts = [];
  const send = (kind, data) => new Promise((ok, no) => { posts.push({ kind, data, ok, no, open: true }); });
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send, events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  // Room below the board, so any card can be at the top of the screen.
  document.body.style.paddingBottom = '3000px';
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  main().style.paddingBottom = '3000px';
  const view = win.BoardView.create(root, '/board-a', { signal: () => () => {}, streaming: () => true });
  view.mount();
  const { B } = view;

  // The page's clock, held still from the first age a test gives a send, so that each age is exact however slow the host.
  const clock = Date.now.bind(Date);
  /** @type {number | null} */
  let held = null;
  Date.now = () => held ?? clock();

  const desk = () => innerWidth >= 900;
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never ${what}`); await settle(); };
  const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const marks = (id) => /** @type {HTMLElement[]} */ ([...el(id).querySelectorAll(':scope > summary .trying')]);
  const probe = root.appendChild(document.createElement('i'));
  const colour = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const inkOf = (node) => { const s = getComputedStyle(node); return node.matches('.status') ? s.borderTopColor : s.color; };
  win.T = {
    settle,
    ready: () => drawn(() => el('t59') && B.state.landed, 'loaded'),
    async enqueue(id, tap) { B.enqueue(`w/${id}`, tap); await settle(); },
    // How many sends of card id the stub has had, by kind.
    posts: (id, kind) => posts.filter((p) => p.data.key === `w/${id}` && p.kind === kind).length,
    // Answers card id's send that is out: taken, failed, refused, or taken back. A failed one's next try is put off, so
    // only the test's own tap starts one.
    async answer(id, how) {
      const post = posts.findLast((p) => p.data.key === `w/${id}` && p.open);
      post.open = false;
      const sendId = post.data.sendId ?? post.data.send;
      if (how === 'fail') post.no(Object.assign(new Error('send failed: 500'), { status: 500 }));
      else if (how === 'refuse') post.no(Object.assign(new Error('send failed: 409'), { status: 409, reason: 'It moved on.' }));
      else {
        const took = post.kind === 'take-back' ? {} : TAKES[post.kind](post.data);
        items = items.map((i) => (i.id === id ? { ...i, ...took } : i));
        version++;
        post.ok({ board: board(), taken: true });
      }
      const now = () => B.outbox.outbox().find((m) => m.sendId === sendId);
      if (how === 'fail') {
        await drawn(() => now()?.tries, 'failed');
        B.outbox.setOutbox(B.outbox.outbox().map((m) => (m.sendId === sendId ? { ...m, retryAt: Date.UTC(2100, 0) } : m)));
      } else await drawn(() => (how === 'refuse' ? now()?.refused : !now()), 'answered');
      await settle();
    },
    async open(id) { el(id).open = true; await drawn(() => el(id).querySelector('.detail .grid'), 'opened'); },
    // Card id, or what selector finds in it, in the middle of the screen, as the owner scrolls it there.
    async show(id, selector = null) { (selector ? el(id).querySelector(selector) : el(id)).scrollIntoView({ block: 'center' }); await settle(); },
    at: (id, selector) => centre(el(id).querySelector(selector).getBoundingClientRect()),
    // What the owner sees of card id: its lane, whether it is under the folded lane, its marks and its refused lines.
    look(id) {
      const at = el(id);
      const lane = /** @type {HTMLElement} */ (at.closest('[data-lane]'));
      const top = at.getBoundingClientRect().top;
      const boxOf = (node) => { const r = node.getBoundingClientRect(); return [r.left, r.top - top, r.width, r.height].map((n) => Math.round(n * 10) / 10); };
      return {
        lane: lane.dataset.lane, under: lane.matches('.unsaved'), shows: at.checkVisibility(), open: at.open,
        action: Boolean(at.querySelector('.card-action')),
        marks: marks(id).map((node) => {
          const s = getComputedStyle(node);
          return { says: node.getAttribute('aria-label'), tries: node.hasAttribute('data-try'), animation: s.animationName, opacity: s.opacity, struck: s.textDecorationLine === 'line-through', dashed: s.borderTopStyle === 'dashed' || s.outlineStyle === 'dashed', red: inkOf(node) === colour('--color-danger') };
        }),
        // Everything in the title row that a mark could push.
        boxes: [boxOf(at), ...[...at.querySelectorAll(':scope > summary :is(.status, .ask-actions > *, .chip, .tag-chip)')].map(boxOf)],
        refused: [...at.querySelectorAll('.sub.refused')].map((n) => n.textContent.trim()),
      };
    },
    // → how many px across and down a finger lands on card id's mark, through its middle.
    reach(id) {
      const node = marks(id)[0];
      const { x, y } = centre(node.getBoundingClientRect());
      const run = (dx, dy) => { let n = 0; while (n < 400 && node.contains(document.elementFromPoint(x + dx * n, y + dy * n))) n++; return n; };
      return [run(-1, 0) + run(1, 0) - 1, run(0, -1) + run(0, 1) - 1];
    },
    markAt: (id) => centre(marks(id)[0].getBoundingClientRect()),
    xAt: (id) => centre(el(id).querySelector('.sub.refused [data-unsend]').getBoundingClientRect()),
    // The marks' clocks: when each mark's pulse started, which one clock makes the same.
    clocks: () => [...root.querySelectorAll('.trying')].map((n) => n.getAnimations().find((a) => /** @type {CSSAnimation} */ (a).animationName === 'send-pulse')?.startTime),
    toasts: () => [...document.querySelectorAll('.toast')].map((n) => n.textContent),
    top: (id) => Math.round(el(id).getBoundingClientRect().top),
    async place(id, y) { (desk() ? main() : window).scrollBy(0, el(id).getBoundingClientRect().top - (desk() ? main().getBoundingClientRect().top : 0) - y); await settle(); },
    async scrollTo(y) { (desk() ? main() : window).scrollTo(0, y); await settle(); },
    // Until the banner has given its room back, as it does once a scroll pauses.
    givenBack: () => drawn(() => !(/** @type {HTMLElement} */ (root.querySelector('#lateRoom')).offsetHeight), 'given back'),
    async ask(text) { B.enqueue(undefined, { kind: 'ask', text }); await settle(); },
    // Every send out fails, its next try put off.
    async failAll() {
      for (const post of posts.filter((p) => p.open)) { post.open = false; post.no(Object.assign(new Error('send failed: 500'), { status: 500 })); }
      await drawn(() => B.outbox.outbox().every((m) => m.tries), 'all failed');
      B.outbox.setOutbox(B.outbox.outbox().map((m) => ({ ...m, retryAt: Date.UTC(2100, 0) })));
      await settle();
    },
    // The board takes card id's send, tried again now.
    async saved(id) {
      B.outbox.setOutbox(B.outbox.outbox().map((m) => (m.key === `w/${id}` ? { ...m, retryAt: 0 } : m)));
      await drawn(() => posts.some((p) => p.data.key === `w/${id}` && p.open), 'tried again');
      await win.T.answer(id, 'take');
    },
    // Every send, or only those on the cards ids, as old as seconds, its X too.
    async age(seconds, ids) {
      held ??= clock();
      const at = new Date(held - seconds * 1000).toISOString();
      B.outbox.setOutbox(B.outbox.outbox().map((m) => (ids && !ids.includes(m.key?.slice(2)) ? m : { ...m, ts: at, ...(m.backAt ? { backAt: at } : {}) })));
      await settle();
    },
    late() {
      const banner = /** @type {HTMLElement} */ (root.querySelector('#lateBanner'));
      if (banner.hidden) return null;
      const box = /** @type {HTMLElement} */ (banner.querySelector('.late-card'));
      const r = box.getBoundingClientRect();
      return { says: box.querySelector('b').textContent, text: box.textContent, rows: [...box.querySelectorAll('.late-row')].map((n) => n.textContent.replace(/ since .*$/, '')),
        top: r.top, bottom: r.bottom, left: r.left, right: r.right, room: /** @type {HTMLElement} */ (root.querySelector('#lateRoom')).offsetHeight,
        scrolls: box.scrollHeight > box.clientHeight + 1, sideways: box.scrollWidth > box.clientWidth };
    },
    lanesTop: () => root.querySelector('#lanes').getBoundingClientRect().top,
    // Lets the page's clock run, and waits for a send to turn late by itself.
    lateSoon() {
      held = null;
      return drawn(() => !(/** @type {HTMLElement} */ (root.querySelector('#lateBanner')).hidden), 'late');
    },
    lateAt: () => centre(root.querySelector('#lateBanner .late-card').getBoundingClientRect()),
    lastRowShows() {
      const box = /** @type {HTMLElement} */ (root.querySelector('#lateBanner .late-card'));
      box.scrollTop = box.scrollHeight;
      return [...box.querySelectorAll('.late-row')].at(-1).getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1;
    },
    newRow: () => ({ top: root.querySelector('#newStrip .new-entry').getBoundingClientRect().top }),
    column: () => { const r = (desk() ? main() : document.body).getBoundingClientRect(); return { top: desk() ? r.top : 0, left: desk() ? r.left : 0, right: desk() ? r.right : innerWidth }; },
    async link(up) { if (up) B.linkUp(); else B.linkDown(); await settle(); },
    async landing(on) { B.state.down = on ? { state: 'unreachable' } : null; B.renderLate(); await settle(); },
    // The board with its first n tasks alone, one of each lane first.
    async only(n) {
      items = [...items.filter((i) => ['reviewed', 'done'].includes(i.id)), ...items.filter((i) => !['reviewed', 'done'].includes(i.id)).slice(0, n)];
      version++;
      await B.loadBoard({ via: 'refresh' });
      await drawn(() => !el('t59'), 'shortened');
    },
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/colors.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/hub.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

// Runs steps in a tab `width` px wide: ev evaluates in the page, tapAt taps the point an expression gives with a finger,
// size changes the tab's.
async function onBoard({ width = 390, height = 844, calm = false }, steps) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/board-a/') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = p === '/colors.css' ? fileURLToPath(new URL('../shared/colors.css', import.meta.url)) : path.join(pub, p.replace(/^\/app\//, ''));
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      await tab.cdp('Page.bringToFront');
      const r = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };
    const size = (w, h) => tab.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: width < 900 });
    await size(width, height);
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/board-a/` });
    await loaded;
    await ev('T.ready()');
    const tapAt = async (expression) => {
      const { x, y } = await ev(expression);
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await ev('T.settle()');
    };
    await steps({ ev, tapAt, size });
  } finally {
    await tab.close();
    server.closeAllConnections();
    server.close();
  }
}

const tag = (on) => ({ kind: 'card-tag', fields: { tag: 'ui', on } });
const reviewer = (on) => ({ kind: 'card-reviewer', fields: { reviewer: 'rz', name: 'Zoe', on } });
const bell = (on) => ({ kind: 'card-bell', fields: { on } });
const NOW = '. Tap to try now';
// Each tap: its card, what it sends, its words, the lane its card is in from the tap on, what a refusal reads, and flips,
// what a tap on its mark does where that takes it back. off: it is coming off. n: how many marks it has. drops: the Action
// needed it clears.
const TAPS = [
  { name: 'Done', id: 'done', tap: { kind: 'card-done' }, from: 'review', to: 'done', not: 'Not done' },
  { name: 'Reopen', id: 'reopen', tap: { kind: 'card-reopen' }, from: 'done', to: 'review', not: 'Not reopened' },
  { name: 'Start', id: 'start', tap: { intent: 'build' }, drops: true, not: 'Not started' },
  { name: 'Cancel', id: 'cancel', tap: { kind: 'card-cancel' }, not: 'Not cancelled' },
  { name: 'Block', id: 'block', tap: { kind: 'card-hold', fields: { hold: true } }, not: 'Not blocked' },
  { name: 'Unblock', id: 'unblock', tap: { kind: 'card-hold', fields: { hold: false } }, not: 'Not unblocked' },
  { name: 'Reviewer Zoe added', id: 'person', tap: reviewer(true), not: 'Reviewer not added' },
  { name: 'Reviewer Zoe added', id: 'reviewed', tap: reviewer(true), from: 'review', to: 'review', not: 'Reviewer not added' },
  { name: 'Bump', id: 'bump', tap: { kind: 'card-bump' }, flips: '. Tap to take it off', not: 'Not bumped' },
  { name: 'Unbump', id: 'unbump', tap: { kind: 'card-unbump' }, flips: '. Tap to bump again', off: true, not: 'Not unbumped' },
  { name: 'Notify me', id: 'bell', tap: bell(true), flips: '. Tap to take it off', not: 'Notify me not set' },
  { name: 'Stop notifying me', id: 'unbell', tap: bell(false), flips: '. Tap to keep notifying', off: true, not: 'Bell not taken off' },
  { name: 'Tag ui added', id: 'tag', tap: tag(true), not: 'Tag not added' },
  { name: 'Tag ui removed', id: 'untag', tap: tag(false), off: true, chip: true, not: 'Tag not removed' },
  { name: 'Merge', id: 'merge', tap: { kind: 'card-merge' }, from: 'review', to: 'review', n: 2, drops: true, lead: /^r#\d: Ready · CI passed\. /, not: 'Not merged' },
];

test('each tap pulses in place while it saves, in red while it retries, and a refusal puts it back and says why', { skip: !chromeInstalled }, (t) => onBoard({}, async ({ ev, tapAt }) => {
  for (const { name, id, tap, from = 'todo', to = 'todo', flips, off = false, chip = false, n = 1, drops = false, lead = /^/, not } of TAPS) await t.test(`${name} on ${id}, where a tap while it retries ${flips ? 'takes it back' : 'tries now'}`, async () => {
    const look = () => ev(`T.look('${id}')`);
    const kind = tap.kind ?? 'item-message';
    const enqueue = () => ev(`T.enqueue('${id}', ${JSON.stringify(tap)})`);
    const before = await look();
    assert.deepEqual([before.lane, before.marks, before.action], [from, [], drops]);

    // Refused: back at once, saying why, until its X.
    await enqueue();
    await ev(`T.answer('${id}', 'refuse')`);
    const refused = await look();
    assert.deepEqual([refused.lane, refused.marks, refused.action, refused.refused], [from, [], drops, [`${not}: It moved on.`]]);
    assert.equal(refused.shows, true, 'its reason shows, in a folded lane too');
    await ev(`T.show('${id}')`);
    await tapAt(`T.xAt('${id}')`);
    assert.deepEqual((await look()).refused, [], 'the X takes the reason away');

    // Saving: in the lane it will have, in its own colour.
    await enqueue();
    await ev(`T.show('${id}')`);
    const saving = await look();
    assert.deepEqual([saving.lane, saving.under, saving.shows, saving.action], [to, to === 'done', true, false]);
    assert.equal(saving.marks.length, n);
    for (const mark of saving.marks) {
      assert.deepEqual([mark.says.replace(lead, ''), mark.tries, mark.animation, mark.red, mark.dashed], [`${name}: sending${flips ?? ''}`, false, 'send-pulse', false, false]);
      assert.equal(mark.struck, chip && off, 'struck through while it comes off');
    }

    // Retrying: red, and nothing moved.
    await ev(`T.answer('${id}', 'fail')`);
    const retrying = await look();
    assert.deepEqual([retrying.lane, retrying.under, retrying.marks.length], [to, to === 'done', n]);
    for (const mark of retrying.marks) {
      assert.deepEqual([mark.says.replace(lead, ''), mark.tries, mark.animation, mark.red], [`${name}: not sent, retrying${flips ?? NOW}`, !flips, 'send-pulse', true]);
      assert.deepEqual([mark.struck, mark.dashed], [chip && off, chip && off], 'dashed too while it retries');
    }
    assert.deepEqual(retrying.boxes, saving.boxes, 'nothing shifts');
    // A pixel short, as the edge may fall between two.
    const [across, down] = await ev(`T.reach('${id}')`);
    assert.ok(across >= (flips ? 38 : 44) - 1 && down >= 43, `its touch area is ${across}x${down}`);

    const tries = await ev(`T.posts('${id}', '${kind}')`);
    await tapAt(`T.markAt('${id}')`);
    assert.deepEqual([await ev(`T.posts('${id}', '${kind}')`), await ev(`T.posts('${id}', 'take-back')`)], flips ? [tries, 1] : [tries + 1, 0]);
    assert.equal((await look()).open, false, 'the task stays shut');
    await ev(`T.answer('${id}', 'take')`);
    const after = await look();
    assert.deepEqual([after.lane, after.marks, after.refused], [flips ? from : to, [], []]);
    if (id === 'tag' || id === 'reviewed' || id === 'merge') assert.deepEqual(after.boxes, retrying.boxes, 'nothing shifts as it is saved');
    assert.equal(after.shows, to !== 'done', 'a saved Done goes into the folded lane');
  });
}));

test("a tap on a saving bump takes it off, one on a saving lane icon opens the task, and every mark pulses on one clock", { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, tapAt }) => {
  await ev(`T.enqueue('bump', { kind: 'card-bump' })`);
  await ev(`T.show('bump')`);
  await tapAt(`T.markAt('bump')`);
  await ev(`T.enqueue('block', { kind: 'card-hold', fields: { hold: true } })`);
  assert.equal(await ev(`T.look('bump').marks[0].says`), 'Unbump: sending. Tap to bump again', 'grey while it comes off');
  await ev(`T.show('block')`);
  const clocks = await ev('T.clocks()');
  assert.deepEqual(clocks, clocks.map(() => clocks[0]), 'one clock');
  await tapAt(`T.markAt('block')`);
  assert.equal(await ev(`T.look('block').open`), true);
}));

test("in the open task a retrying tag's name tries now, and its × takes it off at once, with no undo", { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, tapAt }) => {
  const chip = '.grid .add-chip.trying';
  await ev(`T.open('tag')`);
  await ev(`T.enqueue('tag', ${JSON.stringify(tag(true))})`);
  await ev(`T.answer('tag', 'fail')`);
  await ev(`T.show('tag', '${chip}')`);
  await tapAt(`T.at('tag', '${chip} > span')`);
  assert.deepEqual([await ev(`T.posts('tag', 'card-tag')`), await ev(`T.posts('tag', 'take-back')`)], [2, 0]);
  await tapAt(`T.at('tag', '${chip} [data-chip-remove]')`);
  assert.deepEqual([await ev(`T.posts('tag', 'card-tag')`), await ev(`T.posts('tag', 'take-back')`)], [2, 1]);
  await ev(`T.answer('tag', 'take')`);
  assert.deepEqual([(await ev(`T.look('tag')`)).marks, (await ev(`T.look('tag')`)).open], [[], true]);
}));

test('of two taps on one task, one retries in red while the other is saved', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev }) => {
  await ev(`T.enqueue('block', { kind: 'card-bump' })`);
  await ev(`T.answer('block', 'fail')`);
  await ev(`T.enqueue('block', { kind: 'card-hold', fields: { hold: true } })`);
  const both = await ev(`T.look('block').marks`);
  assert.deepEqual(both.map((m) => [m.says, m.red]), [['Block: sending', false], ['Bump: not sent, retrying. Tap to take it off', true]]);
  await ev(`T.answer('block', 'take')`);
  const left = await ev(`T.look('block').marks`);
  assert.deepEqual(left.map((m) => [m.says, m.red]), [['Bump: not sent, retrying. Tap to take it off', true]]);
}));

test('with reduced motion a saving mark is still at half strength, and a retrying one still, red and at full strength', { skip: !chromeInstalled }, () => onBoard({ calm: true }, async ({ ev }) => {
  for (const [id, tap] of [['bump', { kind: 'card-bump' }], ['block', { kind: 'card-hold', fields: { hold: true } }], ['tag', tag(true)], ['merge', { kind: 'card-merge' }]]) {
    await ev(`T.enqueue('${id}', ${JSON.stringify(tap)})`);
    const still = async () => (await ev(`T.look('${id}').marks`)).map((m) => [m.animation, m.opacity, m.red])[0];
    assert.deepEqual(await still(), ['none', '0.5', false], `${id} saving`);
    await ev(`T.answer('${id}', 'fail')`);
    assert.deepEqual(await still(), ['none', '1', true], `${id} retrying`);
  }
}));

for (const width of [390, 1280]) {
  test(`at ${width}px the page stays where it is as a task is bumped, marked done, belled, tagged or replied to, while it saves, retries, is saved or is refused`, { skip: !chromeInstalled }, () => onBoard({ width }, async ({ ev }) => {
    await ev(`T.place('t30', -2)`);
    const was = await ev(`T.top('t30')`);
    const still = async (what) => { const now = await ev(`T.top('t30')`); assert.ok(Math.abs(now - was) <= 1, `${what}: ${was} → ${now}`); };
    /** @type {[string, object][]} */
    const taps = [['t33', { kind: 'card-bump' }], ['t34', { kind: 'card-done' }], ['t35', bell(true)], ['t36', tag(true)], ['t37', { text: 'A reply' }]];
    for (const [id, tap] of taps) {
      const what = `${id} ${JSON.stringify(tap)}`;
      await ev(`T.enqueue('${id}', ${JSON.stringify(tap)})`);
      await still(`${what} saving`);
      await ev(`T.answer('${id}', 'refuse')`);
      await still(`${what} refused`);
      await ev(`T.enqueue('${id}', ${JSON.stringify(tap)})`);
      await still(`${what} again`);
      await ev(`T.answer('${id}', 'fail')`);
      await still(`${what} retrying`);
    }
    // The topmost task itself, bumped: the next one stays.
    const next = await ev(`T.top('t31')`);
    await ev(`T.enqueue('t30', { kind: 'card-bump' })`);
    assert.ok(Math.abs(await ev(`T.top('t31')`) - next) <= 1, 'the task after the bumped one');
    await ev(`T.answer('t30', 'take')`);
    assert.ok(Math.abs(await ev(`T.top('t31')`) - next) <= 1, 'the bump saved');
  }));
}

test('a tap that moves the task a turned phone kept leaves the tasks around it where they were', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, size }) => {
  await ev(`T.place('t30', -2)`);
  // Until the board has recorded its place.
  await ev('new Promise((r) => BoardUI.rest(r))');
  await size(844, 390);
  await ev('T.settle()');
  const next = await ev(`T.top('t31')`);
  await ev(`T.enqueue('t30', { kind: 'card-bump' })`);
  assert.ok(Math.abs(await ev(`T.top('t31')`) - next) <= 1, 'the task after it, bumped');
  // The task before it is the topmost on screen now, and it comes back below that one.
  const before = await ev(`T.top('t29')`);
  await ev(`T.answer('t30', 'refuse')`);
  assert.ok(Math.abs(await ev(`T.top('t29')`) - before) <= 1, 'the task before it, refused');
}));

test('a tap refused while its task is off screen says why in a toast', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev }) => {
  await ev(`T.place('t50', -2)`);
  await ev(`T.enqueue('t2', { kind: 'card-hold', fields: { hold: true } })`);
  await ev(`T.answer('t2', 'refuse')`);
  assert.match((await ev('T.toasts()')).join(' '), /Not sent: It moved on\./);
}));

// [A send still trying after 15 seconds is named in a banner over the board](../docs/adr/2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md)
test('a send is named in the banner once a try has failed and it is 15 s past its tap, oldest first, and a tap on it opens the oldest', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, tapAt }) => {
  await ev(`T.place('t30', -2)`);
  await ev(`T.enqueue('t30', { kind: 'card-bump' })`);
  await ev(`T.enqueue('t44', { text: 'A reply' })`);
  await ev('T.age(20)');
  assert.equal(await ev('T.late()'), null, 'slow alone raises nothing');
  await ev('T.failAll()');
  await ev('T.age(14)');
  assert.equal(await ev('T.late()'), null, '14 s after the tap');
  await ev(`T.age(16, ['t30'])`);
  await ev(`T.age(40, ['t44'])`);
  const late = await ev('T.late()');
  assert.deepEqual([late.says, late.rows], ['Still trying', ['Message · Task t44', 'Bump · Task t30']]);
  assert.match(late.text, /Task t44 since \d{1,2}:\d\d/);
  await tapAt('T.lateAt()');
  assert.equal((await ev(`T.look('t44')`)).open, true, 'the oldest is opened');
  assert.ok(await ev(`T.top('t44')`) >= (await ev('T.late()')).bottom - 1, 'its title is clear of the banner');
  await ev(`T.saved('t44')`);
  await ev(`T.saved('t30')`);
  assert.equal(await ev('T.late()'), null, 'it goes by itself');
}));

test('a send turns late by itself, and one being taken back reads as what it now does, 15 s after its X', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, tapAt }) => {
  await ev(`T.enqueue('bump', { kind: 'card-bump' })`);
  await ev('T.failAll()');
  await ev('T.age(14.4)');
  assert.equal(await ev('T.late()'), null);
  await ev('T.lateSoon()');
  assert.deepEqual((await ev('T.late()')).rows, ['Bump · Task bump']);
  await ev(`T.show('bump')`);
  await tapAt(`T.markAt('bump')`);
  await ev(`T.answer('bump', 'fail')`);
  assert.equal(await ev('T.late()'), null, 'the X is a tap of its own');
  await ev('T.age(16)');
  assert.deepEqual((await ev('T.late()')).rows, ['Unbump · Task bump']);
}));

test('a New task still trying is named by its words, and a tap on the banner shows its row', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev, tapAt }) => {
  await ev(`T.ask('Make the board faster')`);
  await ev('T.failAll()');
  await ev('T.age(20)');
  assert.deepEqual((await ev('T.late()')).rows, ['New task · Make the board faster']);
  await ev(`T.place('t30', -2)`);
  await tapAt('T.lateAt()');
  const row = await ev('T.newRow()');
  assert.ok(row.top >= (await ev('T.late()')).bottom - 1 && row.top < 844, `the New row is on screen below the banner: ${row.top}`);
}));

test('out of reach, one line stands for every send, and the rows come back with the board', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev }) => {
  await ev(`T.enqueue('t2', { text: 'One' })`);
  await ev(`T.enqueue('t3', { text: 'Two' })`);
  await ev('T.failAll()');
  await ev('T.age(20)');
  await ev('T.link(false)');
  const out = await ev('T.late()');
  assert.deepEqual([out.says, out.rows], ['Can’t reach the board', []]);
  assert.match(out.text, /Can’t reach the board · since \d{1,2}:\d\d/);
  await ev('T.link(true)');
  assert.equal((await ev('T.late()')).rows.length, 2);
  await ev(`T.landing(true)`);
  assert.equal(await ev('T.late()'), null, 'the down landing speaks alone');
  await ev(`T.landing(false)`);
  assert.equal((await ev('T.late()')).says, 'Still trying');
}));

test('twelve sends at 390px are each named in full, the banner scrolling inside itself', { skip: !chromeInstalled }, () => onBoard({ height: 420 }, async ({ ev }) => {
  for (let i = 0; i < 12; i++) await ev(`T.enqueue('t${i}', { text: 'A reply' })`);
  await ev('T.failAll()');
  await ev('T.age(20)');
  const late = await ev('T.late()');
  assert.equal(late.rows.length, 12);
  assert.deepEqual([late.scrolls, late.sideways, late.top >= 12, late.bottom <= 420 - 49], [true, false, true, true]);
  assert.equal(await ev('T.lastRowShows()'), true, 'the last row is reached by scrolling the banner');
}));

for (const width of [390, 1280]) {
  test(`at ${width}px nothing on screen moves as the banner comes or goes, scrolled down the board or at its top`, { skip: !chromeInstalled }, () => onBoard({ width }, async ({ ev }) => {
    const late = async () => { await ev(`T.enqueue('t44', { text: 'A reply' })`); await ev('T.failAll()'); await ev('T.age(20)'); };
    const gone = () => ev(`T.saved('t44')`);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${b} → ${a}`);
    await ev(`T.place('t30', -2)`);
    const down = await ev(`T.top('t31')`);
    await late();
    near(await ev(`T.top('t31')`), down, 'scrolled down, as it comes');
    const banner = await ev('T.late()');
    const main = await ev('T.column()');
    assert.ok(banner.top >= main.top && banner.left >= main.left && banner.right <= main.right, `it lies over the top of the board: ${JSON.stringify([banner, main])}`);
    await gone();
    near(await ev(`T.top('t31')`), down, 'scrolled down, as it goes');

    await ev('T.scrollTo(0)');
    const top = await ev(`T.top('reviewed')`);
    await late();
    near(await ev(`T.top('reviewed')`), top, 'at the top, as it comes');
    await ev('T.scrollTo(0)');
    const under = await ev(`T.top('reviewed')`);
    near(under - top, (await ev('T.late()')).room, 'the room above it is as tall as the banner');
    const clear = await ev('T.late()');
    assert.ok(await ev('T.lanesTop()') >= clear.bottom - 1, `at the top, the board starts below the banner: ${await ev('T.lanesTop()')} and ${clear.bottom}`);
    await gone();
    near(await ev(`T.top('reviewed')`), under, 'gone at the top, its room kept while it is on screen');
    await ev('T.scrollTo(200)');
    await ev('T.givenBack()');
    near(await ev(`T.top('reviewed')`), under - 200, 'with nothing moving');
    await ev('T.scrollTo(0)');
    near(await ev(`T.top('reviewed')`), top, 'the board is as it was');
  }));
}

test('on a board too short to scroll, nothing moves as the banner comes', { skip: !chromeInstalled }, () => onBoard({}, async ({ ev }) => {
  await ev('T.only(2)');
  const top = await ev(`T.top('reviewed')`);
  await ev(`T.enqueue('done', { text: 'A reply' })`);
  await ev('T.failAll()');
  await ev('T.age(20)');
  assert.ok(Math.abs(await ev(`T.top('reviewed')`) - top) <= 1);
}));
