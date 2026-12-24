import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fakeGh, prView, writePR, writeReviews, writeMerge, calls } from '../shared/fake-gh.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fillRefs } from '../shared/refs.mjs';

// docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a tap is recorded
// under its sendId before the work it starts, so the page's check finds it while that work still runs.
const site = path.join(home, 'site');
const data = path.join(site, 'data');
const approval = [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-11-04T10:00:00Z', commit_id: 'aaa' }];
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: [
  { id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review' },
  { id: 'A2', title: 'Two', prs: [{ number: 8 }], lane: 'review' },
  { id: 'A3', title: 'Three', lane: 'review' },
] }));
fs.writeFileSync(path.join(data, 'owner.json'), '{"items":[]}');
for (const n of [7, 8]) { writePR(home, n, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'aaa' })); writeReviews(home, n, approval); }
writeMerge(home, 8, { error: 'Base branch was modified\nReview and try the merge again' });

// A gh whose merge of PR 7 says it started, then waits to be released, each through a named pipe, ahead of the fake one.
const fake = fakeGh(home);
const held = path.join(home, 'held');
const started = path.join(home, 'merge-started');
const release = path.join(home, 'merge-release');
fs.mkdirSync(held);
execFileSync('mkfifo', [started, release]);
fs.writeFileSync(path.join(held, 'gh'), `#!/bin/sh
if [ "$1 $2 $3" = "pr merge 7" ]; then echo > '${started}'; read go < '${release}'; fi
exec '${fake}/gh' "$@"
`, { mode: 0o755 });
process.env.PATH = `${held}:${process.env.PATH}`;

const thread = (key) => {
  const file = path.join(data, 'threads', `${key.replace('/', '__')}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
};
const words = (key) => thread(key).map((l) => fillRefs(l.text, l.refs));
const client = (base) => ({
  tap: (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  sent: async (id, key) => (await (await fetch(`${base}/api/sent?id=${id}&key=${encodeURIComponent(key)}`)).json()).recorded,
});

test('a PR Merge reads sent while gh still merges it, a resend merges once, and its line sits above the merged one', async (t) => {
  // Ahead of startBoard's close, which waits for the held merge. A pipe is written only while gh waits to read it.
  let waiting = false;
  const let_go = () => {
    if (waiting) fs.writeFileSync(release, '\n');
    waiting = false;
  };
  t.after(let_go);
  const { base, settled } = await startBoard(t, { site });
  const { tap, sent } = client(base);
  const body = { kind: 'card-merge', key: 't/A1', sendId: 'merge-1' };
  const first = tap(body);
  await fs.promises.readFile(started);
  waiting = true;
  assert.equal(await sent('merge-1', 't/A1'), true);
  assert.deepEqual(words('t/A1'), ['Merge requested']);
  assert.equal(thread('t/A1')[0].sendId, 'merge-1');
  assert.deepEqual([(await first).status, (await tap(body)).status], [200, 200]);
  let_go();
  await settled();
  assert.equal(calls(home).filter((a) => a[1] === 'merge' && a[2] === '7').length, 1);
  assert.deepEqual(words('t/A1').filter((w) => /^Merge/.test(w)), ['Merge requested', 'Merged PR o/r#7']);
});

test('a Merge that gh fails shows the request, then why it did not merge', async (t) => {
  const { base, settled } = await startBoard(t, { site });
  const { tap } = client(base);
  assert.equal((await tap({ kind: 'card-merge', key: 't/A2', sendId: 'merge-2' })).status, 200);
  await settled();
  const [asked, why] = words('t/A2');
  assert.equal(asked, 'Merge requested');
  assert.match(why, /^Not merged: gh pr merge .*Base branch was modified$/);
  assert.equal(thread('t/A2')[1].detail, 'Base branch was modified\nReview and try the merge again', "gh's whole error folds under it");
});

// A Done or Reopen moves the card's ticket, and an Unblock starts its run, before the tap's event is recorded.
test("a Done, Reopen, Block and Unblock line each carries its tap's sendId", async (t) => {
  const { base } = await startBoard(t, { site });
  const { tap } = client(base);
  const taps = [
    { kind: 'card-done', sendId: 'done' }, { kind: 'card-reopen', sendId: 'reopen' },
    { kind: 'card-hold', hold: true, for: '1h', sendId: 'block' }, { kind: 'card-hold', hold: false, sendId: 'unblock' },
  ];
  for (const body of taps) assert.equal((await tap({ ...body, key: 't/A3' })).status, 200);
  assert.deepEqual(thread('t/A3').filter((l) => l.command).map((l) => [l.command, l.sendId]),
    [['done', 'done'], ['reopened', 'reopen'], ['hold', 'block'], ['resume', 'unblock']]);
});
