// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, wave, onHome } from './board-fixture.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const list = MIGRATIONS.filter((m) => m.id === 'hub-reviewers');

test("a board's own reviewers and its item files' copies move into the hub's reviewer list and its picks, then go from both files", async (t) => {
  onHome(t);
  write(at('kickflip', 'reviewers.json'), { reviewers: [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: '' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', reviewers: [
    { name: 'ann', slack_user: 'U1', dm: 'D1', github: 'ann' }, { name: 'Bob', slack_user: 'U2', dm: 'D2', github: 'bob' }] });
  write(at('waves', 'w', 'wave.json'), { ...wave(), reviewers: [{ name: 'Cy', slack_user: 'U3', dm: 'D3' }] });
  const lines = [];
  assert.deepEqual(await runMigrations('board', { site: site('orch'), list, log: (l) => lines.push(l), error: (...e) => assert.fail(e.join(' ')) }), ['hub-reviewers']);

  const hub = read(at('kickflip', 'reviewers.json')).reviewers;
  // Ann was already listed: her blank GitHub login and her DM fill from the board's copy, and her name stays.
  assert.deepEqual(hub.map(({ id, ...r }) => r), [
    { name: 'Ann', slack_user: 'U1', github: 'ann', dm: 'D1' },
    { name: 'Bob', slack_user: 'U2', github: 'bob', dm: 'D2' },
    { name: 'Cy', slack_user: 'U3', github: '', dm: 'D3' },
  ]);
  assert.equal(hub[0].id, 'rann');
  assert.match(hub[1].id, /^r[0-9a-f]{8}$/);
  assert.deepEqual(read(site('orch', 'board.json')), { title: 'Orch', items: 'waves', reviewer_picks: hub.map((r) => r.id) });
  assert.equal('reviewers' in read(at('waves', 'w', 'wave.json')), false);
  assert.deepEqual(lines, ['board.json: reviewers moved to the hub\'s list and picked (3)', 'wave.json: reviewers moved to the hub\'s list']);

  // It runs once per board: the ledger lists it.
  assert.deepEqual(await runMigrations('board', { site: site('orch'), list, log: () => {} }), []);
});

test('a board with no reviewers in any file changes nothing', async (t) => {
  onHome(t);
  const before = read(site('audit', 'board.json'));
  assert.deepEqual(await runMigrations('board', { site: site('audit'), list, log: (l) => assert.fail(l) }), ['hub-reviewers']);
  assert.deepEqual(read(site('audit', 'board.json')), before);
  assert.throws(() => read(at('kickflip', 'reviewers.json')), /ENOENT/);
});
