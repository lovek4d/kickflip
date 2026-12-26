// [A test file that loses its Chrome runs once more](../docs/adr/2026-12-25-2359-a-test-file-that-loses-its-chrome-runs-once-more.md)
// Real runs of small test files that throw what a lost Chrome throws (shared/chrome.mjs CHROME_LOST), with no Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import './board-fixture.mjs'; // a scratch home, where the runs' logs go
import { nodeTests, passTests } from './test-runs.mjs';

const LOST = `Object.assign(new Error("Chrome's connection closed\\nChrome (pid 1): ended by SIGKILL; memory pressure: critical"), { code: 'ERR_CHROME_LOST' })`;

// A folder of test files, each given as the body of its tests, where `run` is 1 the first time the file runs, then 2.
function suite(files) {
  const dir = fs.realpathSync(tempDir('chrome-lost-'));
  for (const [name, body] of Object.entries(files)) {
    const runs = JSON.stringify(path.join(dir, `${name}.runs`));
    fs.writeFileSync(path.join(dir, `${name}.test.mjs`), `import { test, before } from 'node:test';
import fs from 'node:fs';
fs.appendFileSync(${runs}, 'x');
const run = fs.readFileSync(${runs}, 'utf8').length;
const lost = () => { throw ${LOST}; };
${body}`);
  }
  const ran = (name) => fs.readFileSync(path.join(dir, `${name}.runs`), 'utf8').length;
  return { dir, ran };
}

test('a file whose tests failed only as its Chrome was lost runs once more, alone, and its second run stands', async () => {
  const { dir, ran } = suite({
    page: `test('a', () => {}); test('b', () => { if (run === 1) lost(); }); test('c', async (t) => { await t.test('in c', () => { if (run === 1) lost(); }); });`,
    hook: `before(() => { if (run === 1) lost(); }); test('d', () => {});`,
    plain: `test('e', () => {});`,
  });
  const starts = [];
  const r = await nodeTests(dir, { report: { start: (words) => starts.push(words), update() {}, end() {} } });
  assert.equal(r.ok, true, r.failures?.join('\n'));
  assert.deepEqual([r.pass, r.fail], [6, 0], 'each test counts once');
  assert.deepEqual([ran('page'), ran('hook'), ran('plain')], [2, 2, 1]);
  assert.deepEqual(r.chromeLost.map((l) => [...l.files].sort()), [['hook.test.mjs', 'page.test.mjs']]);
  assert.match(fs.readFileSync(r.chromeLost[0].log, 'utf8'), /ERR_CHROME_LOST/, "the first run's output is kept");
  assert.equal(starts.length, 2);
  assert.match(starts[1], /again, with a new Chrome$/);
});

test('a file with a failed check beside the lost Chrome is not run again', async () => {
  const { dir, ran } = suite({ page: `test('a', lost); test('b', () => { throw new Error('a check'); });` });
  const r = await nodeTests(dir);
  assert.deepEqual([r.ok, r.fail, ran('page'), r.chromeLost], [false, 2, 1, undefined]);
});

test("a second run's failed check fails the file by that check, beside the other files' failures", async () => {
  const { dir, ran } = suite({ page: `test('a', () => { if (run === 1) lost(); throw new Error('a check'); });`, other: `test('b', () => { throw new Error('its own'); });` });
  const r = await nodeTests(dir);
  assert.deepEqual([r.ok, r.pass, r.fail, ran('page'), ran('other')], [false, 0, 2, 2, 1]);
  assert.deepEqual(r.failedFiles, ['other.test.mjs', 'page.test.mjs']);
  assert.ok(r.failures.some((f) => f.includes('a check')) && r.failures.some((f) => f.includes('its own')), r.failures.join('\n'));
  assert.ok(!r.failures.some((f) => f.includes('connection closed')), 'the first loss is no failure');
});

test('a file that loses its Chrome twice fails with how it ended and the memory pressure, and the lines say it ran again', async () => {
  const { dir, ran } = suite({ page: `test('a', lost);` });
  const said = [];
  const refused = await passTests(dir, { say: (l) => said.push(l), runTests: (d, opts) => nodeTests(d, opts), outcome: 'nothing landed' }).then(() => assert.fail('passed'), (e) => e);
  assert.equal(ran('page'), 2);
  assert.match(refused.message, /\n\s+Chrome \(pid 1\): ended by SIGKILL; memory pressure: critical/);
  assert.match(said[0], /^page\.test\.mjs lost Chrome with no check failing, so ran once more with a new one; the first output: \//);
});
