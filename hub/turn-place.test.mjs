// [A turned phone keeps the line being read](../docs/adr/2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md)
// The hub page and Hub settings, which the board's own hold doesn't cover, on a real hub in headless Chrome, on a phone
// turned on its side and back. Chrome keeps its scroll as the size changes, so the page moves itself as an iPhone does:
// it scrolls as the resize comes, before the page's own listeners hear of it.
import { inProcessHub, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const SIDE = 874;
const ACROSS = 402;

// Runs in the page before its own scripts: the browser's own scroll as the phone turns, and T, the steps the test drives.
function harness() {
  const win = /** @type {any} */ (window);
  let shift = 0;
  addEventListener('resize', () => { if (shift) scrollBy(0, shift); });
  // Chrome keeps what is in view still as the lines above it wrap anew, which an iPhone doesn't.
  addEventListener('DOMContentLoaded', () => { document.head.appendChild(document.createElement('style')).textContent = '* { overflow-anchor: none !important; }'; });
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never ${what}`); await settle(); };
  const modalBody = () => /** @type {HTMLElement} */ (document.querySelector('#hubSettingsModal[open] .settings-body'));
  const boxOf = (where) => (where === 'modal' ? modalBody() : /** @type {HTMLElement} */ (document.querySelector('.view-hub')));
  // The top of what is in view: the modal's body, else the page, below its header where that is at the top.
  const headerBottom = () => {
    const header = document.querySelector('.view-hub > .top');
    return getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
  };
  const topIn = (where) => (where === 'modal' ? modalBody().getBoundingClientRect().top : headerBottom());
  const marks = {};
  // The first word in box starting at or below the top of `where`, found again by its place in the document's text.
  const wordAt = (where) => {
    const texts = document.createTreeWalker(boxOf(where), NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = /** @type {Text} */ (texts.currentNode);
      if (node.parentElement.closest('.top, dialog:not([open])') || (where === 'page' && node.parentElement.closest('dialog'))) continue;
      for (const m of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + 1);
        const r = range.getBoundingClientRect();
        if (r.height && r.top >= topIn(where)) return { text: node.data, word: m.index };
      }
    }
    throw new Error('no word on screen');
  };
  // Where that word is now, below the top of `where`.
  const at = (where) => {
    const { text, word } = marks[where];
    const texts = document.createTreeWalker(boxOf(where), NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = /** @type {Text} */ (texts.currentNode);
      if (node.data !== text) continue;
      const range = document.createRange();
      range.setStart(node, word);
      range.setEnd(node, word + 1);
      return range.getBoundingClientRect().top - topIn(where);
    }
    throw new Error(`the line is gone: ${text}`);
  };
  win.T = {
    ready: () => drawn(() => document.querySelector('.hub-status .group') && document.querySelector('[data-summary="nightly"]').textContent !== 'Loading…', 'drew the hub page'),
    settle,
    mark(where) { marks[where] = wordAt(where); return at(where); },
    at,
    // Waits for the line to come to `want`, up to the last put-back.
    async back(where, want) { for (let i = 0; i < 180 && Math.abs(at(where) - want) > 1; i++) await frame(); return at(where); },
    async scrollBy(dy, where = 'page') { (where === 'modal' ? modalBody() : window).scrollBy(0, dy); await settle(); },
    scrollNow: () => scrollY,
    modalScroll: () => modalBody().scrollTop,
    // Until the page has recorded the place: this is called with the records then due.
    rest: () => new Promise((r) => win.BoardUI.rest(r)),
    turn: (px) => { shift = px; },
    async openSettings(id) {
      /** @type {HTMLElement} */ (document.querySelector(`.view-hub [data-settings-open="${id}"]`)).click();
      await drawn(() => modalBody()?.querySelector('form'), 'opened the settings');
    },
    async close() { /** @type {HTMLElement} */ (document.querySelector('#hubSettingsModal .settings-footer button')).click(); await drawn(() => !document.querySelector('dialog[open]'), 'closed'); },
    // The owner's touch.
    touch(where = 'page') { boxOf(where).querySelector(where === 'modal' ? '.setting-content, form' : '.hub-status').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); },
    // The page draws `selector` anew, as each of its answers does, with a line more at its top.
    async redraw(selector) {
      const box = document.querySelector(selector);
      box.innerHTML = `<p class="note">A line that was not here before.</p>${box.innerHTML}`;
      await settle();
    },
  };
}

// Runs steps on a phone: ev evaluates in the page, turn turns it, the page scrolling by px as the browser does.
async function onPhone(t, steps) {
  fs.rmSync(web, { recursive: true, force: true });
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const { base } = await inProcessHub(t);
  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  const ev = async (expression) => {
    await tab.cdp('Page.bringToFront');
    const r = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const size = (width, height) => tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await size(ACROSS, SIDE);
  await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await tab.cdp('Page.enable');
  await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('DOMContentLoaded', () => {}); (${harness})()` });
  const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
  await tab.cdp('Page.navigate', { url: `${base}/_hub/` });
  await loaded;
  await ev('T.ready()');
  let upright = true;
  const turn = async (px = -150) => {
    upright = !upright;
    await ev('T.rest()');
    await ev(`T.turn(${px})`);
    if (upright) await size(ACROSS, SIDE); else await size(SIDE, ACROSS);
    await ev('T.settle()');
  };
  await steps({ ev, turn });
}

const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} rather than ${want}`);

test('turning the phone on the hub page and back keeps the line being read', { skip: !chromeInstalled }, (t) => onPhone(t, async ({ ev, turn }) => {
  await ev('T.scrollBy(500)');
  const at = await ev(`T.mark('page')`);
  const was = await ev('T.scrollNow()');
  await turn();
  near(await ev(`T.at('page')`), at, 'turned');
  // Safari scrolls the page once more some time after.
  await ev('T.scrollBy(90)');
  near(await ev(`T.back('page', ${at})`), at, 'after the browser scrolled once more');
  await turn();
  near(await ev('T.scrollNow()'), was, 'turned back');

  // The page draws itself anew at each answer, which moves the lines under a line added above.
  await ev('T.touch()');
  await ev('T.scrollBy(60)');
  await ev('T.rest()');
  await ev(`T.redraw('.hub-status')`);
  const read = await ev(`T.mark('page')`);
  await turn();
  near(await ev(`T.at('page')`), read, 'drawn anew, turned');
  await turn();
  near(await ev(`T.at('page')`), read, 'drawn anew, turned back');
}));

test('turning the phone with the hub page at its top keeps it there', { skip: !chromeInstalled }, (t) => onPhone(t, async ({ ev, turn }) => {
  await turn(150);
  assert.equal(await ev('T.scrollNow()'), 0, 'turned');
  await turn(150);
  assert.equal(await ev('T.scrollNow()'), 0, 'turned back');
}));

test('turning the phone in Hub settings keeps the line being read, and the hub page behind', { skip: !chromeInstalled }, (t) => onPhone(t, async ({ ev, turn }) => {
  await ev('T.scrollBy(500)');
  const behind = await ev(`T.mark('page')`);
  const was = await ev('T.scrollNow()');
  await ev(`T.openSettings('nightly')`);
  // An empty hub's settings fit their sheet, so words enough to scroll it are drawn above them.
  for (let i = 0; i < 16; i++) await ev(`T.redraw('#hubSettingsModal .setting-content')`);
  await ev(`T.scrollBy(700, 'modal')`);
  await ev('T.rest()');
  // The settings draw themselves anew at each answer too.
  await ev(`T.redraw('#hubSettingsModal .setting-content')`);
  assert.ok(await ev('T.modalScroll()') > 150, 'the settings are long enough to be read part way down');
  const line = await ev(`T.mark('modal')`);
  await turn();
  near(await ev(`T.at('modal')`), line, 'the settings, turned');
  await turn();
  near(await ev(`T.at('modal')`), line, 'the settings, turned back');
  await ev(`T.close()`);
  near(await ev('T.scrollNow()'), was, 'the page behind, turned back');
  near(await ev(`T.at('page')`), behind, 'the page behind, its line');
}));
