// A page on a phone-sized Chrome tab, driven by real touch input over the DevTools protocol, for the tests of how a
// finger moves a sheet.
import fs from 'node:fs';
import path from 'node:path';
import { sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// Navigates the tab and returns once the page's load event has fired.
async function load(tab, url) {
  const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
  await tab.cdp('Page.enable');
  await tab.cdp('Page.navigate', { url });
  await loaded;
}
// Returns once the page has painted three frames, so a scroll has been applied.
export const settle = (tab) => tab.cdp('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))', awaitPromise: true });

// One Chrome for the test file that calls it. → onPhone(html, fn), which runs fn with a 390 by 700 tab of its own showing
// html; ev evaluates an expression in the page and returns its value.
export function phoneChrome() {
  const chrome = sharedChrome();
  return async (html, fn) => {
    const file = path.join(tempDir('phone-page-'), 'page.html');
    fs.writeFileSync(file, html);
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: true });
      await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await load(tab, `file://${file}`);
      await fn({ tab, ev });
    } finally { await tab.close(); }
  };
}
// The middle of an element, near its top for a tall one.
export const centreOf = async (ev, selector) => JSON.parse(await ev(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }); })()`));
// One finger down at (x, y), moving by dy in steps, held still, and up. The events carry their own times, so a busy host
// cannot space them unevenly, and the hold leaves Chrome no speed to coast on: coasting can run a scroll backwards.
export async function drag(tab, { x, y }, dy) {
  const start = Date.now() / 1000;
  const send = (type, ms, ...at) => tab.cdp('Input.dispatchTouchEvent', { type, timestamp: start + ms / 1000, touchPoints: at.map((point) => ({ x, y: point, id: 1 })) });
  await send('touchStart', 0, y);
  for (let i = 1; i <= 8; i++) await send('touchMove', i * 16, y + (dy * i) / 8);
  await send('touchEnd', 8 * 16 + 100);
}
