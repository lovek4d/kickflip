import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, prView, writePR, writeReviews, calls } from '../shared/fake-gh.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fillRefs } from '../shared/refs.mjs';

// docs/adr/2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md
// docs/adr/2026-12-22-1403-a-merge-runs-in-the-background-and-its-task-says-so.md: GitHub's refusal is a thread line.
// docs/adr/2026-11-28-0128-a-check-is-its-newest-run.md: a tap with nothing to merge is answered 409, which the outbox drops
// rather than reading it not sent and sending it again; a failed run a later run of the same check replaced holds nothing.
test("the Merge tap merges the card in the board server, and a refusal goes in the card's thread, with no event to wake the session; a done card's tap is a 409", async (t) => {
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review' }, { id: 'A2', title: 'Two', prs: [{ number: 8 }], lane: 'progress' }] }));
  fs.writeFileSync(path.join(data, 'owner.json'), '{"items":[]}');
  const approval = (head) => [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-11-04T10:00:00Z', commit_id: head }];
  const gate = (conclusion, startedAt) => ({ __typename: 'CheckRun', name: 'gate', workflowName: 'ci', status: 'COMPLETED', conclusion, startedAt, completedAt: startedAt });
  writePR(home, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'aaa', statusCheckRollup: [gate('FAILURE', '2026-11-04T09:00:00Z'), gate('SUCCESS', '2026-11-04T09:06:00Z')] })); writeReviews(home, 7, approval('aaa'));
  writePR(home, 8, prView({ failing: ['build'] })); writeReviews(home, 8, []);
  process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
  const { base, settled } = await startBoard(t, { site });
  const tap = (key) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-merge', key }) });
  const items = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items;
  const thread = (key) => fs.readFileSync(path.join(data, 'threads', `${key.replace('/', '__')}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse).map((l) => fillRefs(l.text, l.refs));
  const events = () => (fs.existsSync(path.join(data, 'events.jsonl')) ? fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8') : '');

  assert.equal((await tap('t/A2')).status, 200);
  await settled();
  assert.deepEqual(thread('t/A2'), ['Merge requested', 'Not merged: review: review required; failing: build; merge state: blocked']);
  assert.deepEqual([items()[1].lane, items()[1].merging], ['progress', undefined]);

  assert.equal((await tap('t/A1')).status, 200);
  await settled();
  assert.deepEqual(calls(home).filter((a) => a[1] === 'merge'), [['pr', 'merge', '7', '--repo', 'o/r', '--squash', '--subject', 'feat: the work', '--body', 'Checked it.\n\nCo-Authored-By: Claude <noreply@anthropic.com>']]);
  assert.deepEqual([items()[0].lane, items()[0].prs.map((p) => [p.number, typeof p.merged_at])], ['done', [[7, 'string']]]);
  assert.equal(thread('t/A1').at(-1), 'Merged PR o/r#7');
  assert.doesNotMatch(events(), /card-merge/);

  const again = await tap('t/A1');
  assert.deepEqual([again.status, await again.json()], [409, { error: 't/A1 is done' }]);
});
