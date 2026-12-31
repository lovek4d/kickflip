// docs/adr/2026-12-25-0335-the-questions-sheet-is-one-list-with-a-floating-send.md
// The real questions sheet in headless Chrome over a made-up board, driven with real taps and keys, on a phone and on a
// desktop: each choice is one box, picked by a tap anywhere in it; every question's note box is there, one line until
// it is typed in; and the pill with the count and Send floats over the list and covers no question's end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = ['ui-icon-text', 'ui-requests', 'ui', 'ui-sheet', 'draft-box', 'ui-links', 'ui-enums', 'ui-progress-bar', 'ui-threads', 'ui-questions', 'ui-markdown', 'dialogs', 'app-sends', 'draft-sends', 'app-questions-sheet'];

// Runs in the page: count questions, the second with a diagram in each choice, on a sheet whose send waits, or fails
// when window.failSend is set.
function scenario(count) {
  const win = /** @type {any} */ (window);
  const long = 'A long label that keeps going so it wraps on a phone, with a_name_that_has_no_place_to_break_anywhere_in_it_at_all';
  const plain = (n) => ({ options: [{ id: 'A', label: n === 1 ? long : 'Yes', detail: `Do it. ${long}`, recommended: true }, { id: 'B', label: 'No', existing: true }] });
  const drawn = () => ({ options: ['A', 'B'].map((id) => ({ id, label: `Way ${id}`, detail: 'A detail', diagram: [[{ text: 'Poll' }, { text: 'Wake' }, { text: 'Ask' }, { text: 'Tell' }], [{ text: 'Board', tone: 'info' }]],
    practice: ['See https://example.com/a/very/long/link/that/has/to/wrap/somewhere/inside/its/own/box for more', 'Nothing else changes.'] })) });
  const make = (n, over = {}) => ({ id: `q${n}`, topic: 'item:w/T-1', question: `Which way for number ${n}?`, context: 'Some context.', source: 'T-1', askedBy: 'grill planner', answers: [], state: 'open', ...(n === 2 ? drawn() : plain(n)), ...over });
  const owner = Array.from({ length: count }, (_, i) => make(i + 1));
  const board = { owner, ownerTopics: [{ id: 'item:w/T-1', title: 'T', questions: owner.map((q) => q.id), resolved: 0 }], items: [{ key: 'w/T-1', ref: 'T-1', title: 'A task', lane: 'todo' }], offBoard: {} };
  win.BoardAttach = { files: () => [], list: () => [], paintAll() {}, move() {}, saved: () => [], retryFailed() {}, restore() {}, clear() {}, settled: async () => true, onChange: () => () => {} };
  document.body.insertAdjacentHTML('beforeend', win.BoardQuestionsSheet.markup());
  const sheet = document.querySelector('dialog');
  sheet.style.animation = 'none';
  const kept = {};
  // No server answers a draft here, and none left by an earlier page of this browser counts.
  localStorage.clear();
  win.BoardUI.questionDrafts.use({ root: location.href });
  const qs = win.BoardQuestionsSheet(sheet, {
    board: () => board, send: () => (win.failSend ? Promise.reject(new Error('no')) : new Promise(() => {})), unreachable() {}, toast() {},
    clock: win.BoardUI.retryClock({ later() {}, online: () => true, shown: () => true }), heldUrl: () => 'data:application/json,{}', takeBack: () => new Promise(() => {}), shown: () => true,
    on: (el, type, fn, opts) => el.addEventListener(type, fn, opts), atUnmount() {}, alive: () => true,
    store: { get: (k, d) => kept[k] ?? d, set: (k, v) => { kept[k] = v; } }, siteRoot: '', fetchResolved: async () => [],
    changed: () => { if (kept['answer-sets'].some((m) => m.tries)) win.sendFailed(); },
  });
  qs.open('item:w/T-1');
  win.t = {
    qs, sheet, board, make,
    $: (sel) => sheet.querySelector(sel),
    box: (sel) => { const r = (typeof sel === 'string' ? sheet.querySelector(sel) : sel).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; },
    draft: (id) => win.BoardUI.getDraft(id),
    // Each answer set in the outbox, which keeps them since send never answers: its answers' question, pick and note.
    sent: () => (kept['answer-sets'] ?? []).filter((m) => m.answers).map((m) => m.answers.map((a) => [a.id, a.choice, a.note])),
  };
}
const page = (count) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}../../shared/colors.css"><link rel="stylesheet" href="${pub}style.css"></head><body>
<script>
  window.BoardView = { part() {} };
  // A stand-in for the phone's view, as in sheet-keyboard.test.mjs: view(covered) shrinks it by what a keyboard covers.
  const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: vv });
  window.view = (covered) => { vv.height = innerHeight - covered; vv.dispatchEvent(new Event('resize')); };
</script>
${SCRIPTS.map((f) => `<script src="${pub}${f}.js"></script>`).join('')}
<script>(${scenario})(${count})</script></body></html>`;

const WIDTHS = [390, 1280];
const HEIGHT = 760;
/** @param {{width: number, height?: number, touch?: boolean, count?: number, scheme?: string}} at @param {(v: any) => Promise<void>} body */
async function withSheet({ width, height = HEIGHT, touch = false, count = 3, scheme = 'light' }, body) {
  const file = path.join(tempDir('qs-page-'), 'page.html');
  fs.writeFileSync(file, page(count));
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (touch) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const run = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
      return result.value;
    };
    const frames = () => run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))))');
    const mouse = (type, { x, y }) => tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    // The middle of its first line, which a wrapped link is sure to cover.
    const middle = (sel) => run(`(() => { const el = t.$(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getClientRects()[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const press = async (sel) => { const at = await middle(sel); await mouse('mousePressed', at); await frames(); return { lift: async () => { await mouse('mouseReleased', at); await frames(); } }; };
    const key = async (name, code, text, more = {}) => { await tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, text, ...more }); await tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers: more.modifiers }); await frames(); };
    // Enter with the browser's own default: a new line in a box, the form's submit from a choice. modifiers: 2 Ctrl,
    // 4 ⌘, 8 Shift.
    const enter = (modifiers = 0, more = {}) => key('Enter', 'Enter', modifiers & 6 ? undefined : '\r', { windowsVirtualKeyCode: 13, modifiers, ...more });
    await frames();
    await body({ run, frames, press, key, enter, cdp: tab.cdp, tap: async (sel) => (await press(sel)).lift(), type: async (text) => { await tab.cdp('Input.insertText', { text }); await frames(); } });
  } finally { await tab.close(); }
}
const Q = (n) => `section.q[data-q="q${n}"]`;
const DRAWN = `${Q(2)} .drawn-option[data-opt="A"]`;

for (const width of WIDTHS) {
  test(`at ${width}px a tap anywhere in a choice's box picks it, a second unpicks it, and a link in it does neither`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width }, async ({ run, tap }) => {
      const state = () => run(`[t.$('${DRAWN} input').checked, t.draft('q2').choice ?? null, t.$('#qstatus').textContent]`);
      for (const part of ['.flow', '.practice li:last-child', '.lbl', '.det']) {
        await tap(`${DRAWN} ${part}`);
        assert.deepEqual(await state(), [true, 'A', '1 of 3 answered'], `a tap on ${part} picks`);
        await tap(`${DRAWN} ${part}`);
        assert.deepEqual(await state(), [false, null, '0 of 3 answered'], `a second tap on ${part} unpicks`);
      }
      await run(`t.$('${DRAWN} a').addEventListener('click', (e) => e.preventDefault())`);
      await tap(`${DRAWN} a`);
      assert.deepEqual(await state(), [false, null, '0 of 3 answered'], 'a link is only a link');
      await tap(`${Q(1)} .opt`);
      assert.equal(await run(`t.draft('q1').choice`), 'A', 'a choice with no diagram picks as before');
    });
  });

  test(`at ${width}px a choice's box holds all it has and is the only box drawn, picked or not, light and dark, and nothing runs off the side`, { skip: !chromeInstalled }, async () => {
    for (const scheme of ['light', 'dark']) {
      await withSheet({ width, scheme }, async ({ run, tap }) => {
        const look = () => run(`[...t.sheet.querySelectorAll('.drawn-option, .view-questions > .q > .opt')].map((box) => {
          const r = box.getBoundingClientRect(); const row = box.matches('.drawn-option') ? getComputedStyle(box.querySelector('.opt')) : null;
          const range = document.createRange(); range.selectNodeContents(box);
          return { out: [...range.getClientRects()].filter((c) => c.width && (c.left < r.left - 1 || c.right > r.right + 1 || c.top < r.top - 1 || c.bottom > r.bottom + 1)).length,
            row: row && [row.borderTopWidth, row.backgroundColor, row.boxShadow], ground: getComputedStyle(box).backgroundColor };
        })`);
        const plain = await look();
        await tap(`${DRAWN} .flow`);
        await tap(`${Q(1)} .opt`);
        await run('Promise.all(document.getAnimations().map((a) => a.finished)).then(() => null)');
        const picked = await look();
        for (const box of [...plain, ...picked]) {
          assert.equal(box.out, 0, `${scheme}: something is drawn outside its choice's box`);
          if (box.row) assert.deepEqual(box.row, ['0px', 'rgba(0, 0, 0, 0)', 'none'], `${scheme}: the row inside has a box of its own`);
        }
        assert.deepEqual(picked.map((box, i) => box.ground !== plain[i].ground), [true, false, true, false, false, false], `${scheme}: the picked boxes alone change their ground`);
        assert.equal(await run(`t.$('.reader-body').scrollWidth - t.$('.reader-body').clientWidth`), 0, 'no sideways scroll');
      });
    }
  });

  test(`at ${width}px every question's note box and requests are there, the box one line until typed in, and it holds its height while a press takes the focus`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width, count: 13 }, async ({ run, press, tap, type, frames }) => {
      const heights = () => run(`[...t.sheet.querySelectorAll('textarea.note')].map((b) => Math.round(b.getBoundingClientRect().height))`);
      assert.deepEqual(await heights(), Array(13).fill(44));
      assert.equal(await run(`[...t.sheet.querySelectorAll('.request-row .req')].filter((b) => b.offsetWidth).length`), 39);
      await tap(`${Q(3)} textarea`);
      assert.equal((await heights())[2], 66, 'two lines once it has the focus');
      const pressed = await press(`${Q(3)} .opt:last-of-type`);
      assert.equal((await heights())[2], 66, 'a press elsewhere moves nothing under the finger');
      await pressed.lift();
      await frames();
      assert.deepEqual([(await heights())[2], await run(`t.draft('q3').choice`)], [44, 'B'], 'and lands, the empty box one line again');
      await tap(`${Q(3)} textarea`);
      await type('some words that go on '.repeat(60));
      assert.equal((await heights())[2], 198, 'it grows to eight lines, then scrolls');
      await run(`document.activeElement.blur()`);
      assert.equal((await heights())[2], 198, 'words keep its height');
    });
  });

  test(`at ${width}px the pill floats over the list, clear of the last question and of the box typed in, the keyboard up or not`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width, count: 13 }, async ({ run, tap, type, frames }) => {
      const at = () => run(`({ foot: t.box('.qs-foot'), body: t.box('.reader-body'), sheet: t.box(t.sheet) })`);
      const rest = await at();
      assert.ok(rest.foot.left > rest.sheet.left + 8 && rest.foot.right < rest.sheet.right - 8 && rest.foot.width < rest.sheet.width, 'a pill, not a bar');
      assert.ok(Math.abs((rest.foot.left + rest.foot.right) - (rest.sheet.left + rest.sheet.right)) <= 2, 'in the middle');
      assert.ok(rest.body.bottom > rest.foot.bottom, 'the list runs on under it');
      // With nothing typed in, a thin cover at the foot of the view gets no room.
      await run(`view(55)`);
      await frames();
      assert.ok(Math.abs((await at()).foot.bottom - (rest.sheet.bottom - 10)) <= 1, 'nothing typed in, no room made');
      // With a box typed in: no keyboard, a hardware one's thin bar, which only --kb answers, and a phone's.
      await run(`t.$('${Q(13)} textarea').focus({ preventScroll: true })`);
      for (const covered of [0, 55, 300]) {
        await run(`view(${covered})`);
        await frames();
        assert.equal(await run(`t.sheet.classList.contains('resized')`), width < 900 && covered === 300);
        await run(`t.$('.reader-body').scrollTop = 1e6`);
        const { foot } = await at();
        const floor = Math.min(rest.sheet.bottom, HEIGHT - covered);
        assert.ok(Math.abs(foot.bottom - (floor - 10)) <= 1, `${covered}px covered: it ends 10px above what is under it: ${foot.bottom} vs ${floor}`);
        assert.equal(await run(`getComputedStyle(t.$('.qs-foot')).padding`), '5px', 'its padding is even');
        assert.ok(await run(`t.box('${Q(13)}').bottom`) <= foot.top - 8, 'the last question ends above it');
      }
      // The keyboard opens after the box takes the focus, and covers it.
      await run(`view(0)`);
      await tap(`${Q(7)} textarea`);
      await run(`view(300)`);
      await frames();
      const clear = () => run(`t.box('.qs-foot').top - t.box('${Q(7)} .composer').bottom`);
      assert.ok(await clear() >= 8, `the box and its buttons stay above the pill: ${await clear()}`);
      await type('some words that go on '.repeat(40));
      // At its tallest the box with its buttons can be more than the room left: the box itself stays whole.
      const box = await run(`t.box('${Q(7)} textarea')`);
      assert.ok(box.bottom <= (await at()).foot.top, `the whole box shows as it grows: ${box.bottom}`);
      assert.ok(await run(`t.box('${Q(7)} textarea').top >= t.box('.qs-resolved').bottom`), 'its top in view too');
    });
  });
}

test('at 390px a note box near the foot and one near the top both end between the Resolved band and the pill as the keyboard opens, and stay there', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 390, count: 13 }, async ({ run, frames }) => {
    const settled = async (words) => {
      await frames();
      const [composer, band, foot] = [await run(`t.box(document.activeElement.closest('.composer'))`), await run(`t.box('.qs-resolved')`), await run(`t.box('.qs-foot')`)];
      assert.ok(composer.top >= band.bottom + 7 && composer.bottom <= foot.top - 9, `${words}: ${composer.top} to ${composer.bottom}, in ${band.bottom} to ${foot.top}`);
      // Each of the two that move the list runs again: neither has anything left to do.
      const where = await run(`t.$('.reader-body').scrollTop`);
      await run(`document.activeElement.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); vv.height -= 1; vv.dispatchEvent(new Event('resize')); vv.height += 1; vv.dispatchEvent(new Event('resize'))`);
      await frames();
      assert.ok(Math.abs(await run(`t.$('.reader-body').scrollTop`) - where) <= 1, `${words}: the list moves again`);
    };
    for (const n of [1, 7, 13]) {
      for (const block of ['start', 'end']) {
        const focus = `t.$('${Q(n)} textarea').scrollIntoView({ block: '${block}' }); t.$('${Q(n)} textarea').focus({ preventScroll: true })`;
        await run(`view(0); document.activeElement.blur()`);
        await frames();
        await run(`${focus}; view(300)`);
        await settled(`question ${n} at the ${block}, the keyboard opening on it`);
        await run(`document.activeElement.blur(); ${focus}`);
        await settled(`question ${n} at the ${block}, the keyboard up already`);
      }
    }
    // A scroll away from the box stays, while the phone slides its view.
    await run(`t.$('.reader-body').scrollTop = 0; vv.offsetTop = 40; vv.dispatchEvent(new Event('scroll'))`);
    await frames();
    assert.equal(await run(`t.$('.reader-body').scrollTop`), 0);
  });
});

// A phone on its side with its keyboard up, which covers 324px of it, as Safari's does of an 874×402 phone: below 900px
// the sheet stands on the keyboard, from 900px its list ends at it.
for (const [width, height] of [[874, 402], [956, 440]]) {
  test(`at ${width}×${height} with the keyboard up the head, pill and Resolved band give way to the box typed in, and come back`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width, height, touch: true }, async ({ run, tap, type, frames }) => {
      const shown = () => run(`['.reader-head', '.qs-foot', '.qs-resolved'].map((s) => t.$(s).offsetHeight > 0)`);
      await tap(`${Q(1)} textarea`);
      await run(`view(324)`);
      await frames();
      await type('some words');
      assert.deepEqual(await shown(), [false, false, false]);
      // The line typed in is in view above the keyboard, with nothing drawn over it.
      const line = await run(`(() => { const box = t.box(document.activeElement), list = t.box('.reader-body');
        const x = box.left + 20, y = box.top + 22;
        return { top: box.top - list.top, under: Math.min(list.bottom, visualViewport.height) - y, over: document.elementFromPoint(x, y) === document.activeElement }; })()`);
      assert.ok(line.top >= -1 && line.under >= 0 && line.over, `uncovered: ${JSON.stringify(line)}`);
      await run(`view(0)`);
      await frames();
      assert.deepEqual(await shown(), [true, true, true], 'and back as the keyboard goes');
    });
  });
}

test('a phone upright with the keyboard up keeps the pill and the Resolved band', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 390, touch: true }, async ({ run, tap, frames }) => {
    await tap(`${Q(1)} textarea`);
    await run(`view(336)`);
    await frames();
    assert.deepEqual(await run(`['.qs-foot', '.qs-resolved'].map((s) => t.$(s).offsetHeight > 0)`), [true, true]);
  });
});

test('Space on the picked option unpicks it, and held down does not pick it again', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 1280 }, async ({ run, key }) => {
    await run(`t.$('${Q(1)} input').focus()`);
    const state = () => run(`[t.$('${Q(1)} input').checked, t.draft('q1').choice ?? null]`);
    await key(' ', 'Space', ' ');
    assert.deepEqual(await state(), [true, 'A']);
    await key(' ', 'Space', ' ');
    assert.deepEqual(await state(), [false, null]);
    await key(' ', 'Space', ' ');
    assert.deepEqual(await state(), [true, 'A'], 'and picks it once more');
  });
});

test('a tap on the count goes to the next unanswered question, then the one after, and round to the first', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 390, count: 6 }, async ({ run, frames }) => {
    // The question whose first line is nearest under the sheet's head.
    const top = () => run(`(() => { const y = t.box('.reader-body').top + 40; return [...t.sheet.querySelectorAll('section.q')].find((s) => s.querySelector('.row').getBoundingClientRect().top >= y).dataset.q; })()`);
    const scrolled = (act) => run(`new Promise((r) => { t.$('.reader-body').addEventListener('scrollend', () => r(null), { once: true }); ${act}; })`);
    const count = async () => { await scrolled(`t.$('[data-qs="next"]').click()`); return top(); };
    await run(`for (const n of [1, 3]) t.$('section.q[data-q="q' + n + '"] input').click()`);
    await frames();
    assert.equal(await run(`t.$('#qstatus').textContent`), '2 of 6 answered');
    assert.deepEqual([await count(), await count()], ['q2', 'q4']);
    await scrolled(`t.$('.reader-body').scrollTop = 1e6`);
    assert.equal(await count(), 'q2', 'at the end of the list: round to the first');
    await run(`for (const n of [2, 4, 5, 6]) t.$('section.q[data-q="q' + n + '"] input').click()`);
    assert.deepEqual(await run(`[t.$('#qstatus').textContent, t.$('[data-qs="next"]').disabled]`), ['6 of 6 answered', true]);
  });
});

test('on a phone every control is at least 44px tall, and each question keeps one bar in its state\'s colour: new blue, urgent orange, retrying red, resolved green', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 390 }, async ({ run, frames }) => {
    await run(`t.board.owner.push(t.make(4), t.make(5, { urgent: true })); t.board.ownerTopics[0].questions.push('q4', 'q5'); t.qs.refresh()`);
    await frames();
    assert.deepEqual(await run(`[...t.sheet.querySelectorAll('button, .attach, .proto-view')].filter((b) => b.offsetWidth && !b.matches('.paste-chip') && (b.offsetHeight < 44 || b.offsetWidth < 44)).map((b) => b.outerHTML.slice(0, 120))`), []);
    const bar = (n) => run(`(() => { const s = getComputedStyle(t.$('section.q[data-q="q${n}"]')); return s.borderLeftWidth === '0px' ? null : s.borderLeftColor; })()`);
    const colour = (name) => run(`(() => { const i = document.body.appendChild(document.createElement('i')); i.style.color = 'var(--color-${name})'; return getComputedStyle(i).color; })()`);
    assert.deepEqual([await bar(1), await bar(4), await bar(5)], [null, await colour('info'), await colour('notice')]);
    await run(`window.failSend = true; t.$('${Q(1)} input').click(); new Promise((r) => { window.sendFailed = () => r(null); t.$('form').requestSubmit(); })`);
    await run(`t.qs.open('q1')`);
    await frames();
    assert.match(await run(`t.$('${Q(1)}').textContent`), /retrying…/);
    assert.equal(await bar(1), await colour('danger'));
    await run(`Object.assign(t.board.owner[1], { state: 'resolved', resolved: 'Done', resolved_at: new Date().toISOString() }); t.qs.refresh()`);
    assert.equal(await bar(2), await colour('success'));
  });
});

// docs/adr/2026-12-21-0400-enter-sends-and-shift-enter-adds-a-line.md
const CHOICE = (n) => `${Q(n)} input[value="A"]`;
// The question whose note box or choice has the focus, and which of the two it is.
const FOCUS = `[document.activeElement.closest('section.q')?.dataset.q ?? null, document.activeElement.tagName]`;
const SHOWING = `t.sheet.open && !t.sheet.classList.contains('closing')`;
// Whether that question's first line or note box is in what the list shows.
const inView = (n) => `['.row', 'textarea'].some((part) => { const r = t.box('${Q(n)} ' + part); const b = t.box('.reader-body'); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })`;

for (const width of WIDTHS) {
  test(`at ${width}px ↵ in a note sends its question alone, the sheet moves to the next unanswered one and closes after the last`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width }, async ({ run, tap, type, enter }) => {
      await tap(`${Q(1)} .opt`);
      await tap(`${Q(3)} textarea`);
      await type('later');
      await tap(`${Q(1)} textarea`);
      await type('first');
      await enter();
      assert.deepEqual(await run('t.sent()'), [[['q1', 'A', 'first']]]);
      assert.match(await run(`t.$('${Q(1)}').textContent`), /sending…/);
      assert.deepEqual(await run(`[t.$('${Q(1)} textarea'), t.draft('q3').note, t.$('${Q(3)} textarea').value, t.$('#qstatus').textContent]`), [null, 'later', 'later', '1 of 2 answered']);
      assert.deepEqual(await run(FOCUS), ['q2', 'TEXTAREA']);
      assert.equal(await run(inView(2)), true);
      await type('second');
      await enter();
      assert.deepEqual((await run('t.sent()')).slice(1), [[['q2', null, 'second']]]);
      assert.deepEqual(await run(FOCUS), ['q3', 'TEXTAREA'], 'with none unanswered, the one still to send');
      assert.equal(await run(SHOWING), true);
      await enter();
      assert.deepEqual((await run('t.sent()')).slice(2), [[['q3', null, 'later']]]);
      assert.equal(await run(SHOWING), false);
    });
  });
}

// A send's landing can move a card a question names, which draws the whole sheet again.
test('the box being typed in keeps the focus and the caret as the whole sheet draws again', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 1280 }, async ({ run, tap, type, enter }) => {
    await tap(`${Q(1)} textarea`);
    await type('first');
    await enter();
    await type('second');
    await run('document.activeElement.setSelectionRange(3, 3); window.was = document.activeElement');
    await run(`t.board.items[0].lane = 'progress'; t.qs.refresh()`);
    assert.equal(await run('window.was.isConnected'), false, 'it did draw again');
    assert.deepEqual(await run(FOCUS), ['q2', 'TEXTAREA']);
    assert.deepEqual(await run('[document.activeElement.value, document.activeElement.selectionStart]'), ['second', 3]);
  });
});

test('↵ on a choice sends its question alone, a tapped one holding the focus', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 1280 }, async ({ run, tap, type, enter }) => {
    await tap(`${Q(3)} textarea`);
    await type('later');
    // Safari focuses no radio it clicks, so the sheet does.
    await run(`t.$('${CHOICE(1)}').click()`);
    assert.equal(await run(`document.activeElement === t.$('${CHOICE(1)}')`), true);
    await enter();
    assert.deepEqual(await run('t.sent()'), [[['q1', 'A', '']]]);
    assert.deepEqual(await run(FOCUS), ['q2', 'TEXTAREA']);
    await run(`t.$('${CHOICE(2)}').focus()`);
    await enter();
    await enter(8);
    assert.equal((await run('t.sent()')).length, 1, 'no pick on it: nothing is sent, not the other answer either');
    assert.equal(await run(`t.$('#qstatus').textContent`), 'Pick an option or write a note first.');
  });
});

test('↵ sends nothing with neither a pick nor a note, ending an IME composition, or held down', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 1280 }, async ({ run, tap, type, enter }) => {
    await tap(`${Q(1)} textarea`);
    await enter();
    assert.deepEqual(await run(`[t.sent(), t.$('#qstatus').textContent]`), [[], 'Pick an option or write a note first.']);
    await type('words');
    await run(`for (const how of [{ isComposing: true }, { keyCode: 229 }, { isComposing: true, metaKey: true }]) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...how }))`);
    await enter(0, { autoRepeat: true });
    await enter(4, { autoRepeat: true });
    assert.deepEqual(await run('[t.sent(), document.activeElement.value]'), [[], 'words'], 'a held key adds no line either');
    await enter(8);
    assert.deepEqual(await run('[t.sent(), document.activeElement.value]'), [[], 'words\n']);
  });
});

test('on a phone Return adds a line and sends nothing', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 390 }, async ({ run, tap, type, enter, cdp }) => {
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    assert.equal(await run(`matchMedia('(hover: hover) and (pointer: fine)').matches`), false);
    await run(`t.$('${Q(1)} textarea').focus()`);
    await type('words');
    await enter();
    assert.deepEqual(await run('[t.sent(), document.activeElement.value]'), [[], 'words\n']);
  });
});

// Each way of leaving the focus somewhere in the sheet.
const PLACES = {
  'a note box': async ({ tap }) => tap(`${Q(3)} textarea`),
  'a choice': async ({ run }) => run(`t.$('${CHOICE(1)}').focus()`),
  'the list': async ({ run }) => run(`t.$('.reader-body').focus()`),
  'the Send button': async ({ run }) => run(`t.$('#send').focus()`),
  'the head, tapped': async ({ tap }) => tap('.reader-head h2'),
  'the card name in the head, tapped': async ({ tap }) => tap('.reader-ref'),
  'the pill, tapped beside its buttons': async ({ run, cdp, frames }) => {
    const { left, top, height } = await run(`t.box('.qs-foot')`);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: left + 2, y: top + height / 2, button: 'left', clickCount: 1 });
    await frames();
  },
  'the Resolved head, which draws itself again': async ({ tap }) => tap('[data-qs="resolved"]'),
  'a request, which draws its question again': async ({ tap }) => tap(`${Q(2)} [data-grill]`),
};

for (const [place, go] of Object.entries(PLACES)) {
  test(`⌘↵ sends all that is answered, once, with the focus on ${place}`, { skip: !chromeInstalled }, async () => {
    await withSheet({ width: 1280 }, async (page) => {
      const { run, tap, type, enter } = page;
      await run(`t.board.owner.push(t.make(4, { state: 'resolved', resolved: 'Done', resolved_at: new Date().toISOString() })); t.board.ownerTopics[0].questions.push('q4'); t.board.ownerTopics[0].resolved = 1; t.qs.redraw()`);
      await tap(`${Q(1)} .opt`);
      await tap(`${Q(3)} textarea`);
      await type('note');
      await go(page);
      await enter(place === 'a choice' ? 2 : 4);
      assert.deepEqual(await run('t.sent()'), [[['q1', 'A', ''], ['q3', null, 'note']]]);
    });
  });
}

test('⌘↵ and Ctrl+↵ say there is nothing to send, and leave a box outside the sheet its own', { skip: !chromeInstalled }, async () => {
  await withSheet({ width: 1280 }, async ({ run, tap, enter }) => {
    assert.match(await run(`t.$('#send .key-hint').textContent`), /^(⌘|Ctrl\+)↵$/);
    await run(`t.$('.reader-body').focus()`);
    for (const modifiers of [4, 2]) {
      await run(`t.$('#qstatus').textContent = ''`);
      await enter(modifiers);
      assert.equal(await run(`t.$('#qstatus').textContent`), 'Pick an option or write a note first.');
    }
    await tap(`${Q(1)} .opt`);
    await run(`document.body.appendChild(document.createElement('textarea')).focus()`);
    await enter(4);
    await enter();
    assert.deepEqual(await run('t.sent()'), []);
  });
});
