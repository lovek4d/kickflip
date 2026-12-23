// [A review is a skill you run in a task](../docs/adr/2026-12-23-0143-a-review-is-a-skill-you-run-in-a-task.md)
// What Repo review left behind: its records go by migration, and the lines its reviews wrote on their tasks still draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, write, onHome } from './board-fixture.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { asDrawn, hubLineOf } from './hub-lines.mjs';

const only = MIGRATIONS.filter((m) => m.id === 'drop-arch-reviews');
const file = () => site('orch', 'data', 'arch-reviews.json');

test('the drop-arch-reviews migration removes the review records', async (t) => {
  onHome(t);
  write(file(), { reviews: [{ key: 'w/T-9', title: 'Architecture Nov 17', repo: '/code/r', at: '2026-11-17T09:38:06.960Z' }] });
  const lines = [];
  assert.deepEqual(await runMigrations('board', { site: site('orch'), list: only, log: (l) => lines.push(l) }), ['drop-arch-reviews']);
  assert.equal(fs.existsSync(file()), false);
  assert.deepEqual(lines, ['arch-reviews.json: removed']);
});

test('a board that never ran a review hears nothing from the migration', async (t) => {
  onHome(t);
  assert.deepEqual(await only[0].run({ site: site('orch') }), []);
});

test('the lines a past review wrote on its task still draw, with their marks and tones', () => {
  const stored = [
    { kind: 'hub', line: 'arch-review', text: 'Started an architecture review of kickflip; its report becomes the notes' },
    { kind: 'hub', line: 'findings-settled', text: 'Every finding is settled: filed T-622, T-623.' },
  ];
  assert.deepEqual(stored.map((m) => [asDrawn(m).text, hubLineOf(m).tone, Boolean(hubLineOf(m).mark)]),
    [[stored[0].text, 'orange', true], [stored[1].text, 'green', true]]);
});
