// Two changes to a list on a build record at once both survive
// ([A list on a build record changes only under its file's lock](../docs/adr/2026-12-22-0700-a-list-on-a-build-record-changes-only-under-its-files-lock.md)).
// Each test holds the record's lock until every writer is waiting at it, so each has made any read it makes outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { lockWaits, withFileLock } from '../hub/locks.mjs';
import { at, home, write, read, onHome, site } from './board-fixture.mjs';
import { takeRerun, markRerun } from './build-resume.mjs';
import { answerBuilder } from './runs.mjs';
import * as store from './store.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const STARTED = new Date(Date.now() - 60_000).toISOString();
const DEAD = 2 ** 22 + 1;
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const news = (text) => ({ at: STARTED, from: 'orchestrator', text });
const texts = (list = []) => list.map((n) => n.text).sort();
const linesTexts = (lines) => lines.filter((l) => l.startsWith('New on ')).map((l) => l.split('wrote: ')[1]);

function building(t, more = {}) {
  onHome(t);
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  Object.assign(wave.items.find((i) => i.id === 'A1'), { lane: 'progress', phase: 'building', title: 'fix(board): keep words' });
  write(file, wave);
  write(recordFile(), { label: 'Builder', started: STARTED, kind: 'claude', model: 'opus', session: { id: 's1', pid: process.pid, log: 's1.log', at: STARTED }, ...more });
}

// Runs the writers while the record's lock is held, releasing it once each waits at it. held runs just before.
async function atOnce(writers, held = () => {}) {
  const writer = new AsyncLocalStorage();
  const waiting = new Set();
  let all;
  const allWait = new Promise((resolve) => { all = resolve; });
  const seen = (file) => {
    if (file !== recordFile() || writer.getStore() === undefined) return;
    waiting.add(writer.getStore());
    if (waiting.size === writers.length) all();
  };
  lockWaits.on('wait', seen);
  let done;
  try {
    await withFileLock(recordFile(), async () => {
      done = Promise.all(writers.map((run, i) => writer.run(i, run)));
      await Promise.race([allWait, done]);
      held();
    });
    return await done;
  } finally { lockWaits.off('wait', seen); }
}

const pass = (words) => () => store.passNews(site('orch'), 'w/A1', { from: 'orchestrator', text: words });

test('two pieces of news added at once are both kept', async (t) => {
  building(t, { news: [news('first')] });
  await atOnce([pass('blue'), pass('green')]);
  assert.deepEqual(texts(record().news), ['blue', 'first', 'green']);
});

test('two first pieces of news added at once are both kept', async (t) => {
  building(t);
  await atOnce([pass('blue'), pass('green')]);
  assert.deepEqual(texts(record().news), ['blue', 'green']);
});

test('news added as the waiting news is taken is read once', async (t) => {
  building(t, { news: [news('first')] });
  const [taken] = await atOnce([() => store.takeNews(site('orch'), 'w/A1'), pass('blue')]);
  assert.deepEqual([...linesTexts(taken), ...texts(record().news)].sort(), ['blue', 'first']);
});

test('news added as a marked build is taken up is read once, and an undone take keeps news added since', async (t) => {
  const rerun = { at: STARTED, from: 'orchestrator', text: 'first' };
  building(t, { done: STARTED, handed_back: true, rerun, news: [news('first')] });
  const [taken] = await atOnce([() => takeRerun(site('orch'), 'w/A1'), pass('blue')]);
  assert.deepEqual([...linesTexts(taken.news), ...texts(record().news)].sort(), ['blue', 'first']);
  await atOnce([() => taken.undo(), pass('green')]);
  assert.deepEqual(texts(record().news), ['blue', 'first', 'green']);
});

test('two judgment calls recorded at once are both kept', async (t) => {
  building(t, { calls: [{ at: STARTED, text: 'first' }] });
  const call = (words) => () => store.recordCall(site('orch'), 'w/A1', words, {});
  await atOnce([call('blue'), call('green')]);
  assert.deepEqual(texts(record().calls), ['blue', 'first', 'green']);
});

test('a deferred ask and a judgment call recorded at once are both kept', async (t) => {
  building(t, { calls: [{ at: STARTED, text: 'first' }] });
  fs.mkdirSync(path.join(home, '.claude', 'kickflip', 'sites', 'orch', 'data'), { recursive: true });
  const { id } = await store.askOrchestrator(site('orch'), 'w/A1', 'Which?', {});
  await atOnce([() => answerBuilder(site('orch'), 'w/A1', id, 'Later', { deferred: true }), () => store.recordCall(site('orch'), 'w/A1', 'blue', {})]);
  assert.deepEqual(texts(record().calls), ['Question: Which? (deferred to the owner)', 'blue', 'first']);
});

test('a run launched while its words are being marked gets no rerun mark', async (t) => {
  building(t, { session: { id: 's1', pid: DEAD, log: 's1.log', at: STARTED } });
  const relaunched = () => write(recordFile(), { ...record(), session: { id: 's1', pid: process.pid, log: 's1.log', at: STARTED } });
  const [marked] = await atOnce([() => markRerun(site('orch'), 'w/A1', { agent: 'main', file: recordFile() }, { from: 'orchestrator', text: 'blue' })], relaunched);
  assert.equal(marked, false);
  assert.deepEqual([record().rerun, texts(record().news)], [undefined, ['blue']]);
});

test('words passed while a start makes its worktree are in the start\'s reply', async (t) => {
  building(t, { dispatched: 'hub' });
  const tree = { path: path.join(home, 'tree'), branch: 'A1', repo: path.join(home, 'repo') };
  const worktree = async () => {
    await pass('blue')();
    fs.mkdirSync(tree.path, { recursive: true });
    return tree;
  };
  const { lines } = await store.startBuilder(site('orch'), 'w/A1', { kind: 'build', worktree });
  assert.deepEqual(linesTexts(lines), ['blue']);
  assert.equal(record().news, undefined);
});
