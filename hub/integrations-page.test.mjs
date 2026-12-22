// [Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)
// Linear's and Slack's Integrations rows and settings boxes in headless Chrome on a real hub, at phone and desktop
// widths, light and dark, from a fresh hub through turning each on and off. With KICKFLIP_SHOTS naming a folder, each
// state is also saved there as a PNG to look at.
import { bin, web, write, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, fakeLinear, linearWorld, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;

// Runs in the page: a row or box as it lies, its status word with the colour token it is drawn in, and what is cut.
function measure(selector) {
  const el = /** @type {HTMLElement} */ (document.querySelector(selector));
  const probe = el.appendChild(document.createElement('i'));
  const token = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const colours = { [token('--color-notice')]: 'orange', [token('--color-danger')]: 'red', [token('--color-success')]: 'green', [token('--color-quiet')]: 'grey' };
  probe.remove();
  const word = el.querySelector('.st');
  const button = el.querySelector('.slack-acts form[action="/_hub/settings/slack"] button') ?? el.querySelector('[data-settings-open], [data-linear-remove]');
  const at = button?.getBoundingClientRect();
  return {
    word: word && [word.textContent, colours[getComputedStyle(word).color]],
    button: button?.textContent.trim(), right: at && Math.round(at.right), tall: at && Math.round(at.height),
    wide: document.documentElement.scrollWidth - innerWidth,
    cut: [el, ...el.querySelectorAll('*')].filter((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1 && !x.matches('input')).map((x) => x.className || x.tagName),
    off: [...el.querySelectorAll('button, input, .title, .sub, .note')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth); }).map((x) => x.textContent),
  };
}

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 900, 'light']])) {
  test(`at ${width}px in ${scheme} both rows start grey, both boxes turn their integration on and off, and one that doesn't work is orange`, { skip: !chromeInstalled }, async (t) => {
    fs.rmSync(web, { recursive: true, force: true });
    write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
    // A claude that answers, once the gate file is there, that it has no Slack tools.
    const gate = path.join(web, 'answer');
    const claude = path.join(bin, 'gated-claude');
    fs.writeFileSync(claude, `#!/bin/sh\nwhile [ ! -e '${gate}' ]; do sleep 0.05; done\necho '{"structured_output":{"unreachable":"not-found","sent":[],"failed":[],"asks":[],"threads":[]}}'\n`, { mode: 0o755 });
    const world = linearWorld();
    const linear = await fakeLinear(world).serve();
    const before = { KICKFLIP_CLAUDE: process.env.KICKFLIP_CLAUDE, KICKFLIP_LINEAR_URL: process.env.KICKFLIP_LINEAR_URL };
    Object.assign(process.env, { KICKFLIP_CLAUDE: claude, KICKFLIP_LINEAR_URL: linear.url });
    t.after(() => {
      linear.close();
      for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    });
    const { base } = await inProcessHub(t);
    // The gated claude ends before the hub closes, whatever the test did.
    t.after(() => write(gate, ''));
    const tab = await openTab(chrome.port);
    t.after(() => tab.close());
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
    const reads = (selector, words) => when(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(words)})`);
    const tap = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    // What stands at selector, its picture saved as name.
    const look = async (selector, name) => {
      await run('new Promise((ok) => { let n = 6; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');
      if (selector !== BOX) await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      if (shots) {
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
      }
      const { wide, cut, off, ...drawn } = await run(`(${measure})(${JSON.stringify(selector)})`);
      assert.deepEqual([wide <= 0, cut, off], [true, [], []], `${name}: no sideways scroll, nothing cut, nothing off the screen`);
      return drawn;
    };
    const ROW = (id) => `.hub-status .row:has([data-settings-open="${id}"])`;
    const BOX = '#hubSettingsModal .setting-content';
    const DONE = '#hubSettingsModal .settings-footer [data-settings-dismiss]';
    const TOGGLE = '.slack-acts form[action="/_hub/settings/slack"] button';

    for (const domain of ['Page', 'Runtime']) await tab.cdp(`${domain}.enable`);
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 900 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await tab.cdp('Page.navigate', { url: `${base}/_hub/` });
    await when(`document.querySelector(${JSON.stringify(ROW('slack'))})`);

    const fresh = { slack: await look(ROW('slack'), 'rows-fresh'), linear: await look(ROW('linear'), 'rows-fresh') };
    for (const row of Object.values(fresh)) assert.deepEqual([row.word, row.button], [['not configured', 'grey'], 'Set up']);
    assert.equal(fs.existsSync(path.join(web, 'slack-call.json')), false, 'no Slack call yet');

    // Slack: on, checking until its connector answers, then not ready, with the box open the whole time.
    await tap('[data-settings-open="slack"]');
    await reads(BOX, 'Turn on Slack');
    const off = await look(BOX, 'slack-off');
    assert.deepEqual([off.word, off.button], [['not configured', 'grey'], 'Turn on Slack']);
    await tap(TOGGLE);
    await reads(BOX, 'checking');
    const checking = await look(BOX, 'slack-checking');
    assert.deepEqual([checking.word, checking.button], [['checking', 'grey'], 'Turn off']);
    assert.deepEqual([checking.right, checking.tall], [off.right, off.tall], 'Turn off is where Turn on Slack was');
    write(gate, '');
    await reads(BOX, 'not ready');
    const failing = await look(BOX, 'slack-not-ready');
    assert.deepEqual([failing.word, failing.button, failing.right], [['not ready', 'orange'], 'Turn off', off.right]);
    await tap(DONE);
    await when(`!document.querySelector('#hubSettingsModal').open`);
    await reads(ROW('slack'), 'Configure');
    const down = await look(ROW('slack'), 'rows-slack-not-ready');
    assert.deepEqual([down.word, down.button], [['not ready', 'orange'], 'Configure']);
    await tap('[data-settings-open="slack"]');
    await reads(BOX, 'Turn off');
    await tap(TOGGLE);
    await reads(BOX, 'Turn on Slack');
    await tap(DONE);
    await when(`!document.querySelector('#hubSettingsModal').open`);
    await reads(ROW('slack'), 'not configured');
    assert.equal((await look(ROW('slack'), 'rows-slack-off')).button, 'Set up');

    // Linear: a key Linear refuses, then one that works, then Remove.
    const key = async (value) => {
      await run(`(() => { const input = document.querySelector('#linearKey'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    };
    await tap('[data-settings-open="linear"]');
    await when(`document.querySelector('#linearKey')`);
    assert.equal((await look(BOX, 'linear-off')).button, undefined, 'no Remove with no key');
    await key('lin_api_wrong');
    await reads(BOX, 'not ready');
    const refused = await look(BOX, 'linear-not-ready');
    assert.deepEqual([refused.word, refused.button], [['not ready', 'orange'], 'Remove']);
    await tap(DONE);
    await when(`!document.querySelector('#hubSettingsModal').open`);
    await reads(ROW('linear'), 'Configure');
    assert.deepEqual((await look(ROW('linear'), 'rows-linear-not-ready')).word, ['not ready', 'orange']);
    await tap('[data-settings-open="linear"]');
    await when(`document.querySelector('#linearKey')`);
    await key(world.key);
    await reads(BOX, 'Acme workspace');
    const saved = await look(BOX, 'linear-on');
    assert.deepEqual([saved.word, saved.button], [null, 'Remove']);
    await tap(DONE);
    await reads(ROW('linear'), 'Key set');
    const on = await look(ROW('linear'), 'rows-linear-on');
    assert.deepEqual([on.word, on.button], [['ready', 'green'], 'Configure']);
  });
}
