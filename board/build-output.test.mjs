// [Every line of a build's output shows its time into the build](../docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addOutput, beginOutput, readOutput, startOutput, timesFileOf } from './build-output.mjs';
import { buildLogFile } from './build-script.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const T0 = Date.UTC(2026, 11, 24, 12);
const site = tempDir('kf-build-output-');
const wrote = (file, at) => fs.utimesSync(file, at / 1000, at / 1000);

test("a line is timed by its first byte, whichever pipe the rest of it comes from, and a blank line has a time too", async () => {
  const file = startOutput(site, 'w/A1', '', T0);
  assert.equal(file, buildLogFile(site, 'w/A1'));
  addOutput(file, 'Resolving… ', { at: T0 + 1000 });
  addOutput(file, Buffer.from('from stderr '), { at: T0 + 5000 });
  addOutput(file, 'done\n\nCompiling\nSign', { at: T0 + 9000 });
  addOutput(file, 'ing\n', { at: T0 + 12_000 });
  addOutput(file, 'Exporting\n', { at: T0 + 20_000 });
  wrote(file, T0 + 20_000);
  const out = await readOutput(site, 'w/A1');
  assert.equal(out.text, 'Resolving… from stderr done\n\nCompiling\nSigning\nExporting\n');
  assert.deepEqual(out.times, [1000, 9000, 9000, 9000, 20_000]);
  assert.deepEqual([out.started, out.last, out.start], [T0, T0 + 20_000, 0]);
  assert.ok(Math.abs(out.now - Date.now()) < 60_000, "the host's own time comes with it");
  for (const f of [file, timesFileOf(file)]) assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('output cut to its end keeps the right time on each line, over many more lines than one read takes', async () => {
  const file = startOutput(site, 'w/A2', '', T0);
  const lines = Array.from({ length: 20_000 }, (_, i) => `é line ${i}`);
  for (let i = 0; i < lines.length; i += 100) addOutput(file, `${lines.slice(i, i + 100).join('\n')}\n`, { at: T0 + i * 10 });
  for (const bytes of [100, 200_000]) {
    const out = await readOutput(site, 'w/A2', bytes);
    const shown = out.text.split('\n').slice(0, -1);
    assert.equal(out.start, Buffer.byteLength(`${lines.slice(0, -shown.length).join('\n')}\n`));
    // The part before it, by the byte it starts at, and what comes after a line, by the byte that line starts at.
    const before = await readOutput(site, 'w/A2', 100, { before: out.start });
    const earlier = before.text.split('\n').slice(0, -1);
    assert.deepEqual(earlier, lines.slice(-shown.length - earlier.length, -shown.length));
    assert.equal(before.times.length, earlier.length);
    const after = await readOutput(site, 'w/A2', 200_000, { from: out.start });
    assert.deepEqual([after.text, after.start, after.times], [out.text, out.start, out.times]);
    assert.deepEqual(shown, lines.slice(-shown.length));
    assert.deepEqual(out.times, shown.map((line) => Math.floor(Number(line.split(' ').at(-1)) / 100) * 1000));
  }
});

test('a build started again has none of the last one’s output or times, and one that waited its turn counts from when it began', async () => {
  const file = startOutput(site, 'w/A1', 'Building again.\n', T0 + 100_000);
  beginOutput(file, T0 + 160_000);
  addOutput(file, 'npm ci\n', { at: T0 + 163_000 });
  const out = await readOutput(site, 'w/A1');
  assert.deepEqual([out.text, out.started, out.times], ['Building again.\nnpm ci\n', T0 + 160_000, [0, 3000]]);
});

test('a reason added at the end is a line of its own, after output that stopped in the middle of one', async () => {
  const file = startOutput(site, 'w/A3', '', T0);
  addOutput(file, 'linking', { at: T0 + 1000 });
  addOutput(file, 'It failed.\n', { at: T0 + 2000, ownLine: true });
  assert.deepEqual([(await readOutput(site, 'w/A3')).text, (await readOutput(site, 'w/A3')).times], ['linking\nIt failed.\n', [1000, 2000]]);
  addOutput(file, 'Again.\n', { at: T0 + 3000, ownLine: true });
  assert.equal((await readOutput(site, 'w/A3')).text, 'linking\nIt failed.\nAgain.\n');
});

test('the last output is in whole ms, as the host’s now is, so output just written is never later than now', async () => {
  const file = startOutput(site, 'w/A7', 'one\n', T0);
  fs.utimesSync(file, T0 / 1000 + 5.0007, T0 / 1000 + 5.0007);
  assert.equal((await readOutput(site, 'w/A7')).last, T0 + 5000);
});

test('no output yet has a start and no last output; a log from before the times has none; no log is null', async () => {
  startOutput(site, 'w/A4', '', T0);
  const { now, ...none } = await readOutput(site, 'w/A4');
  assert.deepEqual(none, { text: '', start: 0, line: 0, size: 0, times: [], started: T0, last: null });
  fs.writeFileSync(path.join(site, 'data/try/w__A5.log'), 'old\n');
  assert.deepEqual(await readOutput(site, 'w/A5'), { text: 'old\n', start: 0, line: 4, size: 4 });
  assert.equal(await readOutput(site, 'w/A6'), null);
});
