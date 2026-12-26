import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codeOf } from './code-stamp.mjs';
import { tempDir } from './temp-dir.mjs';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// A module graph of its own: a.mjs imports b.mjs.
function graph() {
  const root = tempDir('code-stamp-');
  const file = (name) => path.join(root, 'lib', name);
  write(file('a.mjs'), "import './b.mjs';\n");
  write(file('b.mjs'), 'export const b = 1;\n');
  return { entry: file('a.mjs'), file, look: () => codeOf(file('a.mjs')).hash };
}

// Every read of a file goes through then(file, text) from here to the returned stop.
function onRead(t, then) {
  const read = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    const text = read(file, ...rest);
    then(String(file), text);
    return text;
  });
  return () => mock.mock.restore();
}
// The files read while run() runs.
function readsOf(t, run) {
  const reads = [];
  const stop = onRead(t, (file) => reads.push(file));
  run();
  stop();
  return reads;
}

test('nothing is read while nothing moved', (t) => {
  const { look } = graph();
  const first = look();
  assert.deepEqual(readsOf(t, () => assert.equal(look(), first)), []);
});

test('changed content is noticed, one of the same size within a second of the last look too', () => {
  const { file, look } = graph();
  const first = look();
  write(file('b.mjs'), 'export const b = 2;\n');
  assert.notEqual(look(), first);
  write(file('b.mjs'), 'export const b = 1;\n');
  assert.equal(look(), first);
});

test('the same content saved again is the same code, hashed once', (t) => {
  const { file, look } = graph();
  const first = look();
  write(file('b.mjs'), 'export const b = 1;\n');
  assert.notDeepEqual(readsOf(t, () => assert.equal(look(), first)), []);
  assert.deepEqual(readsOf(t, () => look()), []);
});

test('a new and a deleted import are noticed, a file not there yet included', () => {
  const { entry, file, look } = graph();
  const first = look();
  write(entry, "import './b.mjs';\nimport './c.mjs';\n");
  const importing = look();
  assert.notEqual(importing, first);
  write(file('c.mjs'), 'export const c = 1;\n');
  const made = look();
  assert.notEqual(made, importing);
  assert.deepEqual(codeOf(entry).files, ['lib/a.mjs', 'lib/b.mjs', 'lib/c.mjs']);
  fs.rmSync(file('c.mjs'));
  assert.equal(look(), importing);
  write(entry, "import './b.mjs';\n");
  assert.equal(look(), first);
});

test('a file that could not be read is read again on the next look, though nothing moved', (t) => {
  const { entry, file, look } = graph();
  const whole = look();
  write(entry, "import './b.mjs';\n// saved\n");
  const stop = onRead(t, (read) => { if (read === file('b.mjs')) throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); });
  const without = look();
  stop();
  assert.deepEqual(codeOf(entry).files, ['lib/a.mjs', 'lib/b.mjs']);
  assert.notEqual(look(), without);
  assert.notEqual(look(), whole);
});

test('a file changed while the hash is being made is noticed on the next look', (t) => {
  const { file, look } = graph();
  // a.mjs is saved again once it has been read, while b.mjs is still to be read.
  const stop = onRead(t, (read) => { if (read === file('b.mjs')) write(file('a.mjs'), "import './b.mjs';\n// saved mid-look\n"); });
  const first = look();
  stop();
  assert.notEqual(look(), first);
});
