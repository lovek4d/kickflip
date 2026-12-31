// [A blocked-until date with a space, or alone, is a time](../docs/adr/2026-12-30-1615-a-blocked-until-date-with-a-space-or-alone-is-a-time.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { at, onHome, read, scratchRepo, site, write } from './board-fixture.mjs';

test('a stored block that is nothing but a date is stored as that time, past ones too, once; words and times stay as they are', async (t) => {
  onHome(t);
  scratchRepo();
  const SET = '2026-12-26T19:00:00.000Z';
  const blocked = (id, until) => ({ id, title: `fix: ${id}`, lane: 'todo', ...(until === undefined ? {} : { blocked_until: until, blocked_until_at: SET }) });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [
    blocked('spaced', '2027-01-08 17:00'), blocked('day', '2027-01-08'), blocked('tee', '2027-01-08T17:00'), blocked('past', '2020-01-08'),
    blocked('words', 'the release after 2027-01-08 ships'), blocked('impossible', '2027-13-45'), blocked('timed', '2027-01-08T17:00:00.000Z'), blocked('none'),
  ] });
  const items = () => read(at('waves', 'w', 'wave.json')).items;
  const lines = [];
  const list = MIGRATIONS.filter((m) => m.id === 'dated-blocks');
  const run = () => runMigrations('board', { site: site('orch'), list, log: (l) => lines.push(l), error: (...said) => assert.fail(said.join(' ')) });

  assert.deepEqual(await run(), ['dated-blocks']);
  assert.deepEqual(lines, ['wave.json: stored the blocked-until time of spaced, day, tee, past']);
  assert.deepEqual(items().map((it) => [it.id, it.blocked_until, it.blocked_until_at]), [
    ['spaced', new Date(2027, 0, 8, 17).toISOString(), SET],
    ['day', new Date(2027, 0, 8, 9).toISOString(), SET],
    ['tee', new Date(2027, 0, 8, 17).toISOString(), SET],
    ['past', new Date(2020, 0, 8, 9).toISOString(), SET],
    ['words', 'the release after 2027-01-08 ships', SET],
    ['impossible', '2027-13-45', SET],
    ['timed', '2027-01-08T17:00:00.000Z', SET],
    ['none', undefined, undefined],
  ]);
  assert.deepEqual(await run(), []);
  assert.deepEqual(await list[0].run({ site: site('orch') }), [], 'run again, it finds nothing left to store');
});
