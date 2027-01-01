// [A pulse ends from the opacity it has](../docs/adr/2027-01-01-1531-a-pulse-ends-from-the-opacity-it-has.md)
// The clock and the endings as functions, then the real scripts and stylesheets in headless Chrome, since only a browser
// says what an icon shows in the moment the page is redrawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, goTo, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { appPage, servePages } from './app-page.mjs';

const heard = [];
class MutationObserver { observe() {} disconnect() {} }
const context = vm.createContext({ document: { addEventListener: (type, fn) => heard.push([type, fn]) }, MutationObserver });
vm.runInContext(fs.readFileSync(new URL('./public/ui-pulses.js', import.meta.url), 'utf8'), context);
const ui = context.BoardUI;

// docs/adr/2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md
test("every pulse beats on one clock: one starting anywhere on the page is set to the document timeline's origin, and no other animation is", () => {
  const anim = (animationName) => ({ animationName, startTime: 812, effect: { getComputedTiming: () => ({ duration: 1400 }) } });
  for (const name of ['pulse', 'pulse-fill', 'sb-pulse', 'send-pulse']) {
    const [own, other] = [anim(name), anim('spin')];
    ui.onePulse({ animationName: name, target: { getAnimations: () => [own, other] } });
    assert.deepEqual([own.startTime, other.startTime], [0, 812], name);
  }
  const spin = anim('spin');
  ui.onePulse({ animationName: 'spin', target: { getAnimations: () => [spin] } });
  assert.equal(spin.startTime, 812);
  assert.ok(heard.some(([type, fn]) => type === 'animationstart' && fn === ui.onePulse));
});

test('from any moment of the beat an ending starts at the opacity there, and takes 0.7 s for the whole way and less from nearer', () => {
  const pulse = { beat: 1400, floor: 0.35 };
  const at = (ms, gone) => {
    const now = ui.beatAt(ms, pulse);
    const { to, ms: lasts, easing } = ui.pulseEnding(now, { ...pulse, gone });
    return [Math.round(now.from * 1000) / 1000, to, Math.round(lasts / 10) * 10, easing];
  };
  // At the top, half way down, at the floor and half way up, some beats in.
  assert.deepEqual([0, 350, 700, 1050].map((ms) => at(14000 + ms, false)), [[1, 1, 0, 'ease-in-out'], [0.675, 1, 350, 'ease-in-out'], [0.35, 1, 700, 'ease-out'], [0.675, 1, 350, 'ease-out']]);
  assert.deepEqual([0, 350, 700, 1050].map((ms) => at(14000 + ms, true)), [[1, 0, 700, 'ease-out'], [0.675, 0, 470, 'ease-out'], [0.35, 0, 240, 'ease-in-out'], [0.675, 0, 470, 'ease-in-out']]);
});

const chrome = sharedChrome();
const skip = { skip: !chromeInstalled };

// Runs in the page: P, the steps the tests drive, over a box that is redrawn by the board's own setHTML.
function steps() {
  const win = /** @type {any} */ (window);
  const { BoardUI } = win;
  const box = document.body.appendChild(document.createElement('div'));
  box.className = 'view-board';
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const draw = (html) => BoardUI.setHTML(box, html);
  const $ = (q) => /** @type {any} */ (box.querySelector(q));
  const shows = (q) => { const el = q && $(q); return el ? Number(getComputedStyle(el).opacity) : null; };
  const ready = async (q, fill) => { for (let i = 0; i < 600; i++) { await frame(); const el = $(q); if (el?.getAnimations().some((a) => a.startTime === 0) && (fill || (shows(q) > 0.55 && shows(q) < 0.9))) return; } throw new Error(`${q} never pulsed`); };
  win.P = {
    frame, draw, $, shows, ready, box,
    // change(), then what was shown just before it at q and is just after it at then, before anything paints.
    async across(q, change, then) {
      const was = shows(q);
      change();
      await null;
      return { was, now: shows(then) };
    },
    line: (since, words, dot) => `<div class="line3 sub agent">${BoardUI.counted('', words, since, dot)}</div>`,
    row: (body) => `<div class="title-wrap"><div class="line1 title">Title</div>${body}<div class="line2 meta">chips</div><div class="line6 sub">foot</div></div>`,
    gone: async () => { await frame(); for (let i = 0; i < 600 && $('.fading'); i++) await frame(); return !$('.fading'); },
  };
}

async function withPage(motion, use) {
  const site = await servePages((pathname) => (pathname === '/' ? appPage(steps) : undefined));
  const tab = await openTab(chrome.port);
  try {
    await setScreen(tab, { width: 390, height: 800 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }] });
    await goTo(tab, site.origin);
    const ev = async (fn) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression: `(${fn})()`, returnByValue: true, awaitPromise: true });
      assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
      return result.value;
    };
    await use(ev);
  } finally { await tab.close(); site.close(); }
}
const same = ({ was, now }, what) => assert.ok(was > 0.5 && was < 0.95 && Math.abs(was - now) < 0.02, `${what}: ${was} then ${now}`);

test('an icon that settles goes on from the opacity it had, whether its node stays or a new one takes its place', skip, async () => {
  await withPage('no-preference', async (ev) => {
    // A status dot's node is patched; a lane icon's is replaced, as its marks make it a control.
    same(await ev(async () => {
      const { P, BoardUI } = /** @type {any} */ (window);
      P.draw(`<p>${BoardUI.iconText('pulse', 'orange', 'working')}</p>`);
      await P.ready('.it-i');
      return P.across('.it-i', () => P.draw(`<p>${BoardUI.iconText('dot', 'green', 'healthy')}</p>`), '.it-dot');
    }), 'patched');
    same(await ev(async () => {
      const { P } = /** @type {any} */ (window);
      P.draw('');
      await P.gone();
      P.draw('<summary><span class="status review trying" data-send="s1"></span></summary>');
      await P.ready('.status');
      const old = P.$('.status');
      const got = await P.across('.status', () => P.draw('<summary><span class="status done"></span></summary>'), '.status.done');
      return P.$('.status') === old ? { was: 0, now: 0 } : got;
    }), 'replaced');
    assert.deepEqual(await ev(async () => {
      const { P } = /** @type {any} */ (window);
      await Promise.all(P.$('.status').getAnimations().map((a) => a.finished));
      return [P.shows('.status'), P.box.querySelectorAll('.fading').length];
    }), [1, 0], 'it ends at full, with nothing faded out beside it');
  });
});

test("an icon that is removed fades from the opacity it had in its own place, survives a redraw, and then the place closes", skip, async () => {
  await withPage('no-preference', async (ev) => {
    const chip = await ev(async () => {
      const { P } = /** @type {any} */ (window);
      const tag = (name, cls = '') => `<span class="tag-chip${cls}"${cls ? ' data-send="s1"' : ''}>${name}</span>`;
      P.draw(`<p>${tag('ui', ' trying off')}${tag('api')}</p>`);
      await P.ready('.trying');
      const left = () => P.box.querySelector('p').lastElementChild.offsetLeft;
      const at = left();
      // Each step to the next redraw runs in one go, so no frame can end the fade between.
      const across = await P.across('.trying', () => P.draw(`<p>${tag('api')}</p>`), '.fading');
      const held = [P.$('p').textContent, left() === at, P.$('.fading').hasAttribute('data-send')];
      P.draw(`<p>${tag('api')}<b>more</b></p>`);
      const kept = P.$('p').textContent;
      return { across, held, kept, gone: await P.gone(), after: P.$('p').textContent };
    });
    same(chip.across, 'removed');
    assert.deepEqual([chip.held, chip.kept, chip.gone, chip.after], [['uiapi', true, false], 'uiapimore', true, 'apimore']);

    const line = await ev(async () => {
      const { P } = /** @type {any} */ (window);
      P.draw(P.row(P.line('2026-12-01T00:00:00Z', 'first') + P.line('2026-12-02T00:00:00Z', 'second')));
      await P.ready('.it-pulse');
      const was = P.shows('.it-pulse');
      P.draw(P.row(`${P.line('2026-12-02T00:00:00Z', 'second')}<div class="line5">new</div>`));
      await null;
      const order = [...P.$('.title-wrap').children].map((el) => `${el.classList[0]}${el.classList.contains('fading') ? ' fading' : ''}:${el.textContent.split(' (')[0]}`);
      const across = { was, now: P.shows('.fading .it-i') };
      return { across, order, gone: await P.gone(), left: P.$('.title-wrap').children.length };
    });
    same(line.across, "the dot of a line that goes");
    assert.deepEqual([line.order, line.gone, line.left], [['line1:Title', 'line3 fading:first', 'line3:second', 'line5:new', 'line2:chips', 'line6:foot'], true, 5], 'the line goes whole, and its neighbours stay as they were');

    const words = await ev(async () => {
      const { P } = /** @type {any} */ (window);
      P.draw(P.row(P.line('2026-12-01T00:00:00Z', 'working')));
      await P.ready('.it-pulse');
      const line = () => P.$('.line3');
      const wordsAt = () => { const range = document.createRange(); range.selectNodeContents([...line().querySelectorAll('span')].findLast((n) => n.textContent)); return Math.round(Math.max(...[...range.getClientRects()].map((r) => r.left))); };
      const was = wordsAt();
      P.draw(P.row(P.line('2026-12-03T00:00:00Z', 'stopped', '')));
      await null;
      return [line().firstElementChild.classList.contains('fading'), line().textContent.split(' (')[0], P.box.querySelectorAll('.line3').length, wordsAt() - was];
    });
    assert.deepEqual(words, [true, 'stopped', 1, 0], "where the line has other words, its dot alone fades before them, and they don't move yet");

    assert.deepEqual(await ev(async () => {
      const { P, BoardUI } = /** @type {any} */ (window);
      P.draw(`<p>${BoardUI.iconText('pulse', 'orange', 'briefing')}</p>`);
      await P.ready('.it-pulse');
      const ink = () => getComputedStyle(P.$('.it-i'), '::before').backgroundColor;
      const was = ink();
      P.draw('<p>ready</p>');
      await null;
      return [P.$('p').textContent, ink() === was];
    }), ['ready', true], 'a dot whose own word went keeps its colour');
  });
});

test('more than a line going, a page back from the background and reduced motion play no ending, and one that pulses again joins the beat', skip, async () => {
  await withPage('no-preference', async (ev) => {
    assert.deepEqual(await ev(async () => {
      const { P } = /** @type {any} */ (window);
      const card = (id) => `<details class="item" data-key="w/${id}"><summary><span class="status review${id === 'a' ? ' trying' : ''}"></span><div>${id}</div></summary></details>`;
      P.draw(card('a') + card('b'));
      await P.ready('.trying');
      P.draw(card('b'));
      await null;
      return [P.$('.fading'), P.$('.status').getAnimations().length];
    }), [null, 0], 'a card that goes');
    const again = await ev(async () => {
      const { P } = /** @type {any} */ (window);
      const bell = (on) => `<p>${on ? '<button class="card-bell trying off" data-send="s2">b</button>' : ''}</p>`;
      P.draw(bell(true));
      await P.ready('.card-bell');
      P.draw(bell(false));
      await null;
      // Held part way, however slow the host.
      const [fading] = P.$('.fading').getAnimations();
      fading.pause();
      fading.currentTime = 100;
      const was = P.shows('.fading');
      P.draw(bell(true));
      await null;
      return { was, now: P.shows('.card-bell'), copies: P.box.querySelectorAll('.card-bell').length };
    });
    assert.ok(Math.abs(again.was - again.now) < 0.02, `it goes on from the copy: ${again.was} then ${again.now}`);
    assert.equal(again.copies, 1);
    assert.deepEqual(await ev(async () => {
      const { P, BoardUI } = /** @type {any} */ (window);
      P.draw('<span class="status todo trying"></span>');
      await P.ready('.trying');
      BoardUI.pulsesReturn();
      P.draw('<span class="status todo"></span>');
      await null;
      return [P.shows('.status'), P.$('.status').getAnimations().length];
    }), [1, 0], 'as the page comes back');
  });
  await withPage('reduce', async (ev) => {
    assert.deepEqual(await ev(async () => {
      const { P, BoardUI } = /** @type {any} */ (window);
      P.draw(`<p>${BoardUI.iconText('pulse', 'orange', 'working')}<span class="tag-chip trying off">ui</span></p>`);
      await P.frame(); await P.frame();
      P.draw(`<p>${BoardUI.iconText('dot', 'green', 'healthy')}</p>`);
      await null;
      return [P.$('.fading'), P.$('.it-i').getAnimations().length];
    }), [null, 0], 'with reduced motion');
  });
});

test("a bar's step fills from where its pulse was, and the next one stays empty until it has", skip, async () => {
  await withPage('no-preference', async (ev) => {
    const bar = await ev(async () => {
      const { P, BoardUI } = /** @type {any} */ (window);
      const draw = (now) => P.draw(BoardUI.progressBar({ count: 3, done: now + 1, now, label: 'x' }));
      const fill = (n) => getComputedStyle(P.box.querySelectorAll('.phase-bars i')[n]).backgroundColor;
      draw(0);
      await P.ready('i.now', true);
      for (let i = 0; i < 600 && !(fill(0) !== fill(2) && /\/ 0\.[4-8]|, 0\.[4-8]/.test(fill(0))); i++) await P.frame();
      const [was, empty] = [fill(0), fill(2)];
      draw(1);
      const left = BoardUI.pulseLeft(P.$('.phase-bars i'));
      await null;
      return { was, now: fill(0), empty, next: fill(1), left };
    });
    const alpha = (colour) => Number(/([\d.]+)\)$/.exec(colour)?.[1]);
    assert.ok(Math.abs(alpha(bar.was) - alpha(bar.now)) < 0.02, `${bar.was} then ${bar.now}`);
    assert.equal(bar.next, bar.empty);
    assert.ok(bar.left > 0 && bar.left <= 700, String(bar.left));
  });
});
