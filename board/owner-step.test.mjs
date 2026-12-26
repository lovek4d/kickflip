// [Finished work waits for the owner only when nobody else can check it](../docs/adr/2026-12-21-2127-finished-work-waits-for-the-owner-only-when-nobody-else-can-check-it.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { home, at, site, write, read, lines, board, wave } from './board-fixture.mjs';
import { shownCard } from './store.mjs';
import { closeCard } from './close.mjs';
import { builderBrief } from './agent-briefs.mjs';
import { STAGING_CHECKS } from './staging-next.mjs';

const STEP = 'Try it on your phone';
const staged = { id: 'A1', title: 'feat: one', phase: 'staging', staged_at: '2026-12-21T10:00:00.000Z', size: 'small', plan: 'a1-notes.md' };
const items = (more = {}) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ ...staged, ...more }] });
const stored = () => read(at('waves', 'w', 'wave.json')).items[0];
const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((l) => l.text);
const set = (...flags) => board('item', 'set', 'w/A1', '--site', 'orch', ...flags);
const ok = async (...flags) => {
  const r = await set(...flags);
  assert.equal(r.code, 0, r.err);
};
// The store reads the board in this process, so HOME is the test's home for the call.
async function inHome(run) {
  const old = process.env.HOME;
  process.env.HOME = home;
  try { return await run(); } finally { process.env.HOME = old; }
}
const view = async () => {
  const c = await inHome(() => shownCard(site('orch'), 'w/A1'));
  return [c.lane, c.next, c.finished];
};
const land = (extra) => inHome(() => closeCard(site('orch'), 'w/A1', 'land', { text: 'Checked.', ...extra }));
const ready = (...flags) => set('--phase', 'ready', '--text', 'Nothing overlaps it.', ...flags);
const WAITS = `After it merges it waits for you: ${STEP}`;
const DROPPED = 'Its step for you was taken off';

test('a task made ready with an owner step says in its thread that it will wait for the owner, and for what', async () => {
  items();
  const r = await ready('--owner-step', STEP);
  assert.equal(r.code, 0, r.err);
  assert.equal(stored().owner_step, STEP);
  assert.deepEqual(thread().slice(-2), ['Marked as ready · Nothing overlaps it.', WAITS]);
});

test('a step set before the task is readied is named as it goes ready, and a task with none says nothing of it', async () => {
  items();
  await ok('--owner-step', STEP);
  assert.equal((await ready()).code, 0);
  assert.equal(thread().at(-1), WAITS);
  items();
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), '');
  assert.equal((await ready()).code, 0);
  assert.equal(thread().at(-1), 'Marked as ready · Nothing overlaps it.');
});

test('a step and a ready check past the length asked for are taken, and their lines say them whole', async () => {
  items();
  const [step, check] = ['x'.repeat(190), 'y'.repeat(190)];
  const r = await set('--phase', 'ready', '--text', check, '--owner-step', step);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(thread().slice(-2), [`Marked as ready · ${check}`, `After it merges it waits for you: ${step}`]);
});

test('an empty --owner-step takes the step and its check off, and the task then closes at its land', async () => {
  items();
  await ok('--owner-step', STEP, '--check', 'tag o/r v*');
  await ok('--owner-step', '');
  assert.deepEqual([stored().owner_step, stored().owner_check], [undefined, undefined]);
  assert.equal(thread().at(-1), DROPPED);
  await land({});
  assert.deepEqual(await view(), ['done', null, true]);
});

test('taking the step off a landed task that waits on it sends it to Done', async () => {
  items();
  await land({ ownerStep: STEP, check: 'tag o/r v*' });
  assert.deepEqual(await view(), ['review', STEP, false]);
  await ok('--owner-step', '');
  assert.deepEqual(await view(), ['done', null, true]);
  assert.deepEqual([stored().owner_step, stored().owner_check], [undefined, undefined]);
  assert.equal(thread().at(-1), DROPPED);
});

test('a landed task with a Next left too stays In Review on the Next once its step is off', async () => {
  items();
  await land({ ownerStep: STEP });
  await ok('--next', 'Turn on the connector');
  await ok('--owner-step', '');
  assert.deepEqual(await view(), ['review', 'Turn on the connector', true]);
  assert.equal(thread().at(-1), DROPPED);
});

test('there is no step to take off a task that has none, and only item set takes an empty one', async () => {
  items();
  const none = await set('--owner-step', '');
  assert.deepEqual([none.code, none.err], [1, 'w/A1 has no owner step to take off\n']);
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', '');
  assert.equal(done.code, 2);
  assert.match(done.err, /item set --owner-step "" takes a step off/);
});

test('the orchestrator is told the rule as it judges a staged task, and a builder as it starts', () => {
  assert.match(STAGING_CHECKS, /--owner-step/);
  const brief = builderBrief({ route: 'orch', tools: false, key: 'w/A1', ref: '#1', title: 't', notes: null, thread: '', worktree: '/w', base: 'main' });
  assert.match(brief, /Pass no --owner-step for what you or the Orchestrator can check/);
});
