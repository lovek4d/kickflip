// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
// Board defaults' Builders, Agents and Orchestrators rows and the sheet each opens, in headless Chrome on a real hub, by
// touch, mouse and keyboard. The test holds each save on its way, so it says when and how the hub answers. With
// KICKFLIP_SHOTS naming a folder, each state is also saved there as a PNG to look at.
import { web, write, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openTab } from '../shared/chrome.mjs';
import { read } from '../shared/hub-settings.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
const STEPS = ['low', 'medium', 'high', 'xhigh', 'max'];

// The hub page in a tab of its own, over settings.
async function hubPage(t, { settings = {}, width = 390, height = 844, scheme = 'light' } = {}) {
  fs.rmSync(web, { recursive: true, force: true });
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  write(path.join(web, 'settings.json'), settings);
  const { base } = await inProcessHub(t);
  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  const touch = width < 900;
  const run = async (expression) => {
    const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    return result.value;
  };
  // Resolves once check, an expression, holds in the page.
  const when = (check) => run(`new Promise((resolve) => {
    const look = () => { if (${check}) { watch.disconnect(); resolve(true); } };
    const watch = new MutationObserver(look);
    watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    look();
  })`);
  const frames = () => run('new Promise((ok) => { let n = 2; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');

  // Each save as it leaves the page, held until go (the hub answers it) or fail (nobody does).
  const saves = [];
  const waiting = [];
  tab.on((m) => {
    if (m.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = m.params;
    const save = { said: `${new URL(request.url).pathname.replace('/_hub/settings/', '')} ${request.postData}`,
      go: () => tab.cdp('Fetch.continueRequest', { requestId }),
      refuse: (error) => tab.cdp('Fetch.fulfillRequest', { requestId, responseCode: 400, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ error })).toString('base64') }) };
    if (waiting.length) waiting.shift()(save); else saves.push(save);
  });
  const nextSave = () => (saves.length ? Promise.resolve(saves.shift()) : new Promise((resolve) => { waiting.push(resolve); }));

  for (const domain of ['Page', 'Runtime']) await tab.cdp(`${domain}.enable`);
  await tab.cdp('Fetch.enable', { patterns: [{ urlPattern: '*/_hub/settings/*', requestStage: 'Request' }] });
  // Never mobile: its viewport can go back to the page's top by itself just after a script's scroll.
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  if (touch) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await tab.cdp('Page.navigate', { url: `${base}/_hub/` });
  await when(`document.querySelector('#status')?.textContent === 'now' && document.querySelector('[data-runs-open]')`);

  // The finger or the mouse, down at the first of points, over the rest, and up on the last; cancel takes it away instead.
  async function press(points, { cancel = false, hold = async () => {} } = {}) {
    const [first, ...rest] = points;
    if (touch) {
      const send = (type, at) => tab.cdp('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ ...at, id: 1 }] : [] });
      await send('touchStart', first);
      for (const p of rest) await send('touchMove', p);
      await hold();
      await send(cancel ? 'touchCancel' : 'touchEnd');
    } else {
      const send = (type, at) => tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons: 1, clickCount: 1 });
      await send('mousePressed', first);
      for (const p of rest) await send('mouseMoved', p);
      await hold();
      await send('mouseReleased', points.at(-1));
    }
    await frames();
  }
  const middle = async (selector) => {
    await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'nearest' })`);
    return run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  };
  const bar = (model, step) => middle(`#level-${model}-${STEPS.indexOf(step)}`);
  return {
    tab, run, when, frames, press, bar, saves, nextSave,
    tap: async (selector) => press([await middle(selector)]),
    tapBar: async (model, step) => press([await bar(model, step)]),
    key: async (key, code, text) => { for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key, code, ...(type === 'keyDown' && text ? { text } : {}), windowsVirtualKeyCode: { Tab: 9, Enter: 13, ' ': 32, ArrowRight: 39 }[key] }); await frames(); },
    // The row comes to the middle of the screen first, clear of the header, which covers what is scrolled under it.
    open: async (name) => { await run(`document.querySelector('[data-runs-open="${name}"]').scrollIntoView({ block: 'center' })`); await press([await middle(`[data-runs-open="${name}"]`)]); await when(`document.querySelector('#runsSheet').open`); },
    close: async () => { await press([await middle('#runsSheet [data-runs-dismiss]')]); await when(`!document.querySelector('#runsSheet').open`); await frames(); },
    rows: () => run(`[...document.querySelectorAll('.board-defaults [data-runs-open]')].map((r) => [r.querySelector('.title').textContent, r.querySelector('.sub').textContent])`),
    // A model's section: its word, the bars filled, the one pressed, what its heading and error say, and whether it is in use.
    level: (model) => run(`(() => {
      const meter = document.querySelector('#level-${model}-0').parentNode, section = meter.closest('section');
      return { word: meter.querySelector('.level-word').textContent, filled: meter.querySelectorAll('button.in').length, pressed: [...meter.querySelectorAll('[aria-pressed="true"]')].map((b) => b.getAttribute('aria-label')),
        state: section.querySelector('.runs-state')?.textContent ?? (meter.classList.contains('changing') ? 'pulsing' : null), error: section.querySelector('.runs-error')?.textContent ?? null, unused: section.querySelector('.runs-unused')?.textContent ?? null };
    })()`),
    said: (model) => when(`document.querySelector('#level-${model}-0').closest('section').querySelector('.runs-state')?.textContent === 'Saved'`),
    shot: async (name) => {
      if (!shots) return;
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
    },
  };
}

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[320, 640, 'light'], [390, 844, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px in ${scheme} the rows say what is set, and each opens a sheet with its model and both models' levels, nothing cut and every word readable`, { skip: !chromeInstalled }, async (t) => {
    const p = await hubPage(t, { width, height, scheme, settings: { agentModel: 'sonnet', orchestratorModel: 'opus', thinking: { 'builders.opus': 'high', 'agents.opus': 'max', 'agents.sonnet': 'low' } } });
    assert.deepEqual(await p.rows(), [['Builders', 'Auto · Opus high · Sonnet default'], ['Agents', 'Sonnet · low'], ['Orchestrators', 'Opus · default']]);
    await p.run(`document.querySelector('.board-defaults').scrollIntoView()`);
    await p.frames();
    await p.shot('rows');
    for (const [name, models, unused] of /** @type {[string, string[], string | null][]} */ ([['builders', ['Opus', 'Auto', 'Sonnet'], null], ['agents', ['Opus', 'Auto', 'Sonnet'], 'opus'], ['orchestrators', ['Opus', 'Sonnet'], 'sonnet']])) {
      await p.open(name);
      await p.frames();
      await p.shot(name);
      assert.deepEqual(await p.run(`[...document.querySelectorAll('#runsSheet [data-model-pick]')].map((b) => b.textContent)`), models);
      assert.deepEqual(await p.run(`[...document.querySelectorAll('#runsSheet h3')].map((h) => h.textContent)`), ['Model', 'Opus thinking', 'Sonnet thinking']);
      for (const model of ['opus', 'sonnet']) assert.equal((await p.level(model)).unused, model === unused ? 'Not in use now' : null, `${name} ${model}`);
      const { cut, low } = await p.run(`(() => {
        const sheet = document.querySelector('#runsSheet');
        const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgb = (colour) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
        const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const ground = (el) => { for (; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === 255) return c.slice(0, 3); } };
        const contrast = (el) => { const [a, b] = [light(rgb(getComputedStyle(el).color).slice(0, 3)), light(ground(el))].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
        return { cut: [...sheet.querySelectorAll('*')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 1 && (r.left < 0 || r.right > innerWidth || (x.clientWidth > 1 && x.scrollWidth > x.clientWidth + 1)); }).map((x) => x.className || x.tagName),
          low: [...sheet.querySelectorAll('.level-word, .runs-hint, .runs-unused, h3')].map((el) => [el.textContent, Math.round(contrast(el) * 10) / 10]).filter(([, c]) => c < 4.5) };
      })()`);
      assert.deepEqual([cut, low], [[], []], name);
      await p.close();
    }
    assert.equal(await p.run('document.documentElement.scrollWidth <= innerWidth'), true);
  });
}

for (const width of [390, 1280]) {
  test(`at ${width}px a tap picks a bar at once, a tap on the picked bar drops it, and a drag saves the bar it ends on, once, and never drops`, { skip: !chromeInstalled }, async (t) => {
    const p = await hubPage(t, { width, settings: { theme: 'kept' } });
    await p.open('builders');
    assert.deepEqual(await p.level('opus'), { word: 'default', filled: 5, pressed: [], state: null, error: null, unused: null });
    assert.equal(await p.run(`document.querySelector('#level-opus-now').textContent`), 'default, Claude Code decides');

    await p.tapBar('opus', 'high');
    assert.deepEqual(await p.level('opus'), { word: 'high', filled: 3, pressed: ['high'], state: 'pulsing', error: null, unused: null });
    const picked = await p.nextSave();
    assert.equal(picked.said, 'builders-opus-thinking value=high');
    await picked.go();
    await p.said('opus');
    assert.deepEqual(read(), { theme: 'kept', thinking: { 'builders.opus': 'high' } });
    assert.equal((await p.rows())[0][1], 'Auto · Opus high · Sonnet default', 'the row under the sheet follows');

    // A drag back onto the picked bar, and one that only moves down it, keep it and save nothing.
    const [low, high, max] = [await p.bar('opus', 'low'), await p.bar('opus', 'high'), await p.bar('opus', 'max')];
    await p.press([high, low, high]);
    await p.press([high, { x: high.x, y: high.y + 14 }]);
    assert.deepEqual([(await p.level('opus')).word, p.saves.length], ['high', 0]);
    // A drag shows each bar it is on and saves the last.
    await p.press([low, high, max], { hold: async () => { await p.frames(); assert.equal((await p.level('opus')).word, 'max'); assert.equal(p.saves.length, 0); } });
    const dragged = await p.nextSave();
    assert.equal(dragged.said, 'builders-opus-thinking value=max');
    await dragged.go();
    await p.said('opus');
    assert.equal(p.saves.length, 0, 'once');

    await p.tapBar('opus', 'max');
    assert.deepEqual(await p.level('opus').then((l) => [l.word, l.filled, l.pressed]), ['default', 5, []]);
    const dropped = await p.nextSave();
    assert.equal(dropped.said, 'builders-opus-thinking value=default');
    await dropped.go();
    await p.said('opus');
    assert.deepEqual(read(), { theme: 'kept', thinking: {} });
    assert.equal(await p.run(`document.querySelector('#runsSheet').open`), true, 'no drag on the bars pulls the sheet away');
  });
}

test('a finger the phone takes back puts the bar back, saving nothing', { skip: !chromeInstalled }, async (t) => {
  const p = await hubPage(t, { settings: { thinking: { 'builders.sonnet': 'low' } } });
  await p.open('builders');
  await p.press([await p.bar('sonnet', 'low'), await p.bar('sonnet', 'max')], { cancel: true });
  assert.deepEqual([(await p.level('sonnet')).word, p.saves.length], ['low', 0]);
});

// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test('each section saves alone, and the last of several quick taps wins, though an earlier one reaches the hub after it', { skip: !chromeInstalled }, async (t) => {
  const p = await hubPage(t);
  await p.open('agents');
  await p.tapBar('opus', 'low');
  const first = await p.nextSave();
  await p.tapBar('opus', 'max');
  const last = await p.nextSave();
  assert.deepEqual([first.said, last.said], ['agents-opus-thinking value=low', 'agents-opus-thinking value=max']);
  // The model and the other level save while that one is still out.
  await p.tap('#runs-model-opus');
  await p.tapBar('sonnet', 'medium');
  const [model, sonnet] = [await p.nextSave(), await p.nextSave()];
  assert.deepEqual([model.said, sonnet.said], ['agent-model value=opus', 'agents-sonnet-thinking value=medium']);
  await sonnet.go();
  await p.said('sonnet');
  assert.deepEqual(await p.level('opus').then((l) => [l.word, l.state]), ['max', 'pulsing'], "another section's answer leaves a pick on its way as it is");
  await model.go();
  assert.equal((await p.level('sonnet')).unused, 'Not in use now');
  await last.go();
  await p.said('opus');
  await first.go();
  await p.frames();
  assert.equal((await p.level('opus')).word, 'max', 'an older answer never shows its bar');
  assert.equal(p.saves.length, 0);
  assert.deepEqual(read(), { agentModel: 'opus', thinking: { 'agents.opus': 'max', 'agents.sonnet': 'medium' } });
  assert.deepEqual((await p.rows())[1], ['Agents', 'Opus · max']);
});

test('a save that fails shows what the hub holds and why, in its section, or in a toast once the sheet is closed', { skip: !chromeInstalled }, async (t) => {
  const p = await hubPage(t, { settings: { thinking: { 'orchestrators.opus': 'low' } } });
  await p.open('orchestrators');
  await p.tapBar('opus', 'max');
  await (await p.nextSave()).refuse('The settings file is locked');
  await p.when(`document.querySelector('.runs-error')`);
  assert.deepEqual(await p.level('opus'), { word: 'low', filled: 1, pressed: ['low'], state: null, error: 'The settings file is locked', unused: null });
  await p.shot('failed');
  await p.tapBar('opus', 'max');
  assert.equal((await p.level('opus')).error, null, 'a new pick clears it');
  const late = await p.nextSave();
  await p.close();
  await late.refuse('The settings file is locked');
  await p.when(`[...document.querySelectorAll('.toast')].some((toast) => toast.textContent === 'Not saved: The settings file is locked')`);
  await p.open('orchestrators');
  assert.deepEqual(await p.level('opus').then((l) => [l.word, l.error]), ['low', null]);
});

test('the bars are toggle buttons by keyboard: each a Tab stop, Space and Enter pick and drop, the arrows do nothing, and the change is said', { skip: !chromeInstalled }, async (t) => {
  const p = await hubPage(t, { width: 1280, height: 900 });
  await p.open('builders');
  const at = () => p.run('document.activeElement.id');
  const heard = () => p.run(`document.querySelector('.runs-say').textContent`);
  assert.deepEqual(await p.run(`(() => { const g = document.querySelector('#level-opus-0').parentNode; return [g.getAttribute('role'), g.getAttribute('aria-label'), g.getAttribute('aria-describedby'), document.querySelector('.runs-say').getAttribute('aria-live')]; })()`),
    ['group', 'Opus thinking', 'level-opus-now', 'polite']);
  await p.run(`document.querySelector('#level-opus-0').focus()`);
  await p.key('Tab', 'Tab');
  assert.equal(await at(), 'level-opus-1');
  await p.key('ArrowRight', 'ArrowRight');
  assert.deepEqual([await at(), (await p.level('opus')).word], ['level-opus-1', 'default']);
  await p.key(' ', 'Space', ' ');
  assert.deepEqual([await at(), (await p.level('opus')).word, await heard()], ['level-opus-1', 'medium', 'Opus thinking: medium']);
  await (await p.nextSave()).go();
  await p.said('opus');
  await p.key('Enter', 'Enter', '\r');
  assert.deepEqual([await at(), (await p.level('opus')).word, await heard()], ['level-opus-1', 'default', 'Opus thinking: default, Claude Code decides']);
  await (await p.nextSave()).go();
  await p.said('opus');
  await p.close();
  assert.equal(await p.run('document.activeElement.dataset.runsOpen'), 'builders', 'closing gives the focus back to the row');
});
