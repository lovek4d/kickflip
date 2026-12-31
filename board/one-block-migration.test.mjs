// [A block with text asks when it ends, and one without just unblocks](../docs/adr/2026-12-30-1700-a-block-with-text-asks-when-it-ends.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { at, onHome, read, site, write } from './board-fixture.mjs';

test('each stored block becomes one record, once: its times the later one, its reason text to check, and text with nothing to wait for checked 4 hours on', async (t) => {
  onHome(t);
  const NOW = Date.parse('2026-12-31T10:00:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const [SOON, LATER] = ['2027-01-02T09:00:00.000Z', '2027-01-05T09:00:00.000Z'];
  const four = new Date(NOW + 4 * 3_600_000).toISOString();
  const task = (id, fields) => ({ id, title: `fix: ${id}`, lane: 'todo', phase: 'discussing', ...fields });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [
    task('timed', { blocked_until: SOON }),
    task('worded', { blocked_until: 'the API ships' }),
    task('reasoned', { blocked_until: SOON, block_reason: 'the window opens then' }),
    task('owners', { held: true, pick_up_at: SOON }),
    task('both', { held: true, pick_up_at: SOON, blocked_until: LATER }),
    task('waiting', { deps: ['open'], block_reason: 'shares the send bar' }),
    task('waited', { deps: ['ended'], block_reason: 'shares the send bar' }),
    task('unheld', { pick_up_at: SOON, unblock_timed: true }),
    task('done', { lane: 'done', blocked_until: 'x', block_reason: 'y' }),
    task('open'), task('ended', { lane: 'done' }),
    task('new', { blocked_until: 'the API ships', block_time: LATER }),
  ] });
  const items = () => read(at('waves', 'w', 'wave.json')).items;
  const lines = [];
  const list = MIGRATIONS.filter((m) => m.id === 'one-block');
  const run = () => runMigrations('board', { site: site('orch'), list, log: (l) => lines.push(l), error: (...said) => assert.fail(said.join(' ')) });

  assert.deepEqual(await run(), ['one-block']);
  assert.deepEqual(lines, ['wave.json: stored the block of timed, worded, reasoned, owners, both, waiting, waited, unheld, done as one record']);
  const stored = Object.fromEntries(items().map((it) => [it.id, [it.blocked_until, it.block_time, it.held]]));
  assert.deepEqual(stored, {
    timed: [undefined, SOON, undefined],
    worded: ['the API ships', four, undefined],
    reasoned: ['the window opens then', SOON, undefined],
    owners: [undefined, SOON, true],
    both: [undefined, LATER, true],
    waiting: ['shares the send bar', undefined, undefined],
    waited: [undefined, undefined, undefined],
    unheld: [undefined, undefined, undefined],
    done: [undefined, undefined, undefined],
    open: [undefined, undefined, undefined],
    ended: [undefined, undefined, undefined],
    new: ['the API ships', LATER, undefined],
  });
  assert.equal(items().some((it) => ['pick_up_at', 'block_reason', 'unblock_timed'].some((field) => field in it)), false);
  assert.deepEqual(await run(), []);
  assert.deepEqual(await list[0].run({ site: site('orch') }), [], 'run again, it finds nothing left to store');
});
