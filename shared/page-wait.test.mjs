// docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md
// Needs a real headless Chrome, so it is skipped where none is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openTab, startChrome } from './chrome.mjs';
import { untilInPage } from './page-wait.mjs';
import { tempDir } from './temp-dir.mjs';
import { chromeInstalled } from './test-helpers.mjs';

const skip = !chromeInstalled && 'no Chrome';

test('a wait in the page answers once its expression is truthy, and by time, frames or none, what stands otherwise', { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-wait-')));
  try {
    const tab = await openTab(chrome.port);
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
      return result.value;
    };
    assert.equal(await ev(untilInPage('(window.looks = (window.looks ?? 0) + 1) > 3 && window.looks')), 4);
    assert.equal(await ev(untilInPage('false', "'as it stands'", 100)), 'as it stands');
    assert.equal(await ev(untilInPage('false', 'null', 100)), null);
    await assert.rejects(ev(untilInPage('nothing.here')), /nothing is not defined/);
    await ev('window.requestAnimationFrame = () => 0');
    assert.equal(await ev(untilInPage('false', "'no frames'", 100)), 'no frames');
    await tab.close();
  } finally { await chrome.stop(); }
});
