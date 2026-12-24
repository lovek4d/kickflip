// Two changes to a list on a build record at once both survive
// ([A list on a build record changes only under its file's lock](../docs/adr/2026-12-22-0700-a-list-on-a-build-record-changes-only-under-its-files-lock.md)).
// Each test holds the record's lock until every writer is waiting at it, so each has made any read it makes outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atOnce as writeAtOnce } from '../shared/test-helpers.mjs';
import { at, home, newsOf, write, read, onHome, site } from './board-fixture.mjs';
import { takeRerun, markRerun } from './build-resume.mjs';
import { answerBuilder } from './runs.mjs';
import * as store from './store.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const STARTED = new Date(Date.now() - 60_000).toISOString();
const DEAD = 2 ** 22 + 1;
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
// The words waiting for the run.
const waiting = () => newsOf(record()).map(([, text]) => text).sort();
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

const atOnce = (writers, held) => writeAtOnce(recordFile(), writers, held);

const pass = (words) => () => store.passNews(site('orch'), 'w/A1', { from: 'orchestrator', text: words });

test('two pieces of news added at once are both kept', async (t) => {
  building(t);
  await pass('first')();
  await atOnce([pass('blue'), pass('green')]);
  assert.deepEqual(waiting(), ['blue', 'first', 'green']);
});

test('two first pieces of news added at once are both kept', async (t) => {
  building(t);
  await atOnce([pass('blue'), pass('green')]);
  assert.deepEqual(waiting(), ['blue', 'green']);
});

test('news added as the waiting news is taken is read once, and two takes at once give it once', async (t) => {
  building(t);
  await pass('first')();
  // A take changes only what the run was told, so the writers meet at that file's lock.
  const told = () => site('orch', 'data', 'run-notes', record().told);
  const take = () => store.takeNews(site('orch'), 'w/A1');
  const [taken] = await writeAtOnce(told(), [take, pass('blue')]);
  assert.deepEqual([...linesTexts(taken), ...waiting()].sort(), ['blue', 'first']);
  await pass('green')();
  const left = waiting();
  assert.deepEqual(linesTexts((await writeAtOnce(told(), [take, take])).flat()).sort(), left);
});

test('news added as a marked build is taken up is read once, and an undone take keeps every word', async (t) => {
  building(t, { done: STARTED, handed_back: true });
  await markRerun(site('orch'), 'w/A1', { agent: 'main', file: recordFile() }, { from: 'orchestrator', text: 'first' });
  const [taken] = await atOnce([() => takeRerun(site('orch'), 'w/A1'), pass('blue')]);
  await atOnce([() => taken.undo(), pass('green')]);
  assert.deepEqual(waiting(), ['blue', 'first', 'green']);
  const again = await takeRerun(site('orch'), 'w/A1');
  await pass('late')();
  await again.resumed(true);
  assert.deepEqual([linesTexts(again.news).sort(), waiting()], [['blue', 'first', 'green'], ['late']]);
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
  assert.deepEqual([record().rerun, waiting()], [undefined, ['blue']]);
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
  assert.deepEqual(waiting(), []);
});
