// docs/adr/2026-11-12-1110-a-test-waits-on-state-and-fails-only-at-5x-its-budget.md
// sharedChrome's probe: a page that throws or rejects before it reports fails the probe at once with the page's error,
// where a page that throws nothing keeps the wait's full limit, and a page that reports, late or after a throw, passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromeInstalled, sharedChrome } from './test-helpers.mjs';
import { tempDir } from './temp-dir.mjs';

const chrome = sharedChrome();
const skip = !chromeInstalled && 'Chrome is not installed';
const dir = tempDir('probe-pages-');
const page = (name, script) => {
  const file = path.join(dir, `${name}.html`);
  fs.writeFileSync(file, `<!doctype html><body><script>${script}</script></body>`);
  return `file://${file}`;
};
const report = `document.body.insertAdjacentHTML('beforeend', '<pre id="probe">{"ok":true}</pre>');`;

test('a page that throws before it reports fails the probe at once with its error', { skip }, async () => {
  await assert.rejects(chrome.probe(page('throws', `document.getElementById('missing').click(); ${report}`), 390), /the page threw[^]*TypeError[^]*click/);
});

test('a page whose promise rejects before it reports fails the probe at once with its error', { skip }, async () => {
  await assert.rejects(chrome.probe(page('rejects', `Promise.reject(new Error('no layout today'));`), 390), /the page threw[^]*no layout today/);
});

test('a page that reports late, or throws after it reports, still passes', { skip }, async () => {
  assert.deepEqual(await chrome.probe(page('late', `requestAnimationFrame(() => requestAnimationFrame(() => { ${report} }));`), 390), { ok: true });
  assert.deepEqual(await chrome.probe(page('after', `${report} Promise.reject(new Error('after the report'));`), 390), { ok: true });
});
