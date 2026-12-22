import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fakeGh, prView, writePR, writeReviews, calls } from '../shared/fake-gh.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { mergeCard } from './merge-card.mjs';

// docs/adr/2026-12-22-1403-a-merge-runs-in-the-background-and-its-task-says-so.md

// A gh whose merge of PR 7 says it started, then waits to be released, each through a named pipe, and whose merges of
// PRs 41 and 42 are killed before GitHub answers, ahead of the fake one.
const fake = fakeGh(home);
const held = path.join(home, 'held');
const started = path.join(home, 'merge-started');
const release = path.join(home, 'merge-release');
fs.mkdirSync(held);
execFileSync('mkfifo', [started, release]);
fs.writeFileSync(path.join(held, 'gh'), `#!/bin/sh
if [ "$1 $2 $3" = "pr merge 7" ]; then echo > '${started}'; read go < '${release}'; fi
case "$1 $2 $3" in "pr merge 41"|"pr merge 42") kill -TERM $$;; esac
exec '${fake}/gh' "$@"
`, { mode: 0o755 });
process.env.PATH = `${held}:${process.env.PATH}`;

const green = { reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'aaa' };
const approval = [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-11-04T10:00:00Z', commit_id: 'aaa' }];
const ALREADY = /already merging/;

let sites = 0;
// A board of its own with items, each PR of theirs approved, green and clean on GitHub.
function boardOf(items) {
  const site = path.join(home, `site-${++sites}`);
  const data = path.join(site, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: items.map((it) => ({ title: it.id, lane: 'review', ...it })) }));
  fs.writeFileSync(path.join(data, 'owner.json'), '{"items":[]}');
  for (const { number } of items.flatMap((it) => it.prs)) { writePR(home, number, prView(green)); writeReviews(home, number, approval); }
  return {
    site,
    stored: (id) => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.find((it) => it.id === id),
    words: (id) => {
      const file = path.join(data, 'threads', `t__${id}.jsonl`);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((l) => fillRefs(l.text, l.refs)) : [];
    },
  };
}
const client = (base) => ({
  tap: (id, sendId) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-merge', key: `t/${id}`, sendId }) }),
  sent: async (id, sendId) => (await (await fetch(`${base}/api/sent?id=${sendId}&key=t%2F${id}`)).json()).recorded,
  card: async (id) => (await (await fetch(`${base}/api/board`)).json()).items.find((it) => it.key === `t/${id}`),
});
const mergesOf = (n) => calls(home).filter((a) => a[1] === 'merge' && a[2] === String(n)).length;

test("a slow Merge answers its tap at once and reads merging until GitHub finishes, and a second tap or the command line starts no second merge", async (t) => {
  const { site, stored, words } = boardOf([{ id: 'A1', prs: [{ number: 7 }] }]);
  // Ahead of startBoard's close, which waits for the held merge. The pipe is written only while gh waits to read it.
  let waiting = false;
  const letGo = () => { if (waiting) fs.writeFileSync(release, '\n'); waiting = false; };
  t.after(() => {
    letGo();
    // Ends the read below when gh never wrote to it.
    fs.closeSync(fs.openSync(started, 'r+'));
  });
  const { base, settled } = await startBoard(t, { site });
  const { tap, sent, card } = client(base);

  const first = tap('A1', 'one');
  const endedEarly = first.then(async (res) => {
    const said = await res.clone().text();
    await settled();
    throw new Error(`the tap ended with no gh pr merge: ${res.status} ${said.slice(0, 300)}; thread: ${words('A1').join(' | ')}`);
  });
  await Promise.race([fs.promises.readFile(started), endedEarly]);
  waiting = true;
  const merging = await card('A1');
  assert.deepEqual([merging.merging, merging.action, merging.next], [true, null, 'Merging']);
  assert.equal(await sent('A1', 'one'), true);
  assert.equal((await first).status, 200);

  const second = await tap('A1', 'two');
  assert.equal(second.status, 409);
  assert.match((await second.json()).error, ALREADY);
  await assert.rejects(mergeCard(site, 't/A1'), ALREADY);
  assert.deepEqual(words('A1'), ['Merge requested']);

  letGo();
  await settled();
  assert.equal(mergesOf(7), 1);
  assert.deepEqual(words('A1'), ['Merge requested', 'Merged PR o/r#7']);
  assert.deepEqual([stored('A1').lane, stored('A1').merging], ['done', undefined]);
});

test('two devices tapping Merge at once start one merge', async (t) => {
  const { site, words } = boardOf([{ id: 'A1', prs: [{ number: 20 }] }]);
  const { base, settled } = await startBoard(t, { site });
  const { tap } = client(base);
  const answers = await Promise.all([tap('A1', 'phone'), tap('A1', 'desk')]);
  await settled();
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
  assert.equal(mergesOf(20), 1);
  assert.deepEqual(words('A1'), ['Merge requested', 'Merged PR o/r#20']);
});

test("a tapped merge whose gh ends with no answer goes on reading merging, then ends Merged once GitHub reads merged, or not merged once GitHub has had its time", async (t) => {
  const { site, stored, words } = boardOf([{ id: 'A1', prs: [{ number: 41 }] }, { id: 'A2', prs: [{ number: 42 }] }]);
  let ahead = 0;
  const { base, minute, settled } = await startBoard(t, { site, now: () => new Date(Date.now() + ahead) });
  const { tap, card } = client(base);
  for (const id of ['A1', 'A2']) assert.equal((await tap(id, id)).status, 200);
  await settled();
  minute();
  await settled();
  for (const id of ['A1', 'A2']) {
    assert.deepEqual(words(id), ['Merge requested'], id);
    assert.equal((await card(id)).merging, true, id);
  }

  writePR(home, 41, { ...prView(green), state: 'MERGED', mergedAt: new Date().toISOString() });
  minute();
  await settled();
  assert.deepEqual([stored('A1').lane, stored('A1').merging, words('A1')], ['done', undefined, ['Merge requested', 'Merged PR o/r#41']]);
  assert.deepEqual(words('A2'), ['Merge requested']);

  ahead = 5 * 60_000;
  minute();
  await settled();
  assert.deepEqual([stored('A2').merging, words('A2')], [undefined, ['Merge requested', 'Not merged: the merge stopped before GitHub merged it']]);
});

test("a merge its process never finished ends with GitHub's own state, waiting while GitHub may still finish it", async (t) => {
  const gone = spawnSync('true').pid;
  const at = '2026-12-22T10:00:00.000Z';
  const { site, stored, words } = boardOf([
    { id: 'A1', prs: [{ number: 31 }], merging: { at, pid: gone } },
    { id: 'A2', prs: [{ number: 32 }], merging: { at, pid: gone } },
    // Its pid runs, but in a process that started after the merge did.
    { id: 'A3', prs: [{ number: 33 }], merging: { at, pid: process.pid } },
    { id: 'A4', prs: [{ number: 34 }], merging: { at: new Date(Date.now() + 60_000).toISOString(), pid: process.pid } },
  ]);
  writePR(home, 31, { ...prView(green), state: 'MERGED', mergedAt: '2026-12-22T10:00:30Z' });
  let clock = Date.parse(at) + 60_000;
  const { base, minute, settled } = await startBoard(t, { site, now: () => new Date(clock) });
  const { card } = client(base);
  await settled();
  assert.deepEqual([stored('A1').lane, stored('A1').merging, words('A1')], ['done', undefined, ['Merged PR o/r#31']]);
  assert.equal((await card('A2')).merging, true, 'gh may still be merging it');
  assert.deepEqual(words('A2'), []);

  clock += 5 * 60_000;
  minute();
  await settled();
  for (const { id, n } of [{ id: 'A2', n: 32 }, { id: 'A3', n: 33 }]) {
    assert.deepEqual(words(id), ['Not merged: the merge stopped before GitHub merged it'], id);
    assert.equal(stored(id).merging, undefined, id);
    assert.equal(mergesOf(n), 0, id);
  }
  assert.ok(stored('A4').merging, 'a merge whose process still runs is left to it');
});
