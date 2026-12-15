// A lander runs on its own record, agents/<id>@lander.json, beside the build it lands: its start, progress and done,
// with no --agent, act on that record, and the builder's own record stays as the build left it, so a later resume
// finds the builder
// ([A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, write, read, onOrch, launched, record, itemOf, threadOf } from './board-fixture.mjs';

const lander = () => read(at('waves', 'w', 'agents', 'A1@lander.json'));
// A1's build, handed back with a call and verified, as builder verified leaves one waiting to land.
function verifiedBuild() {
  const worktree = at('kickflip', 'worktrees', 'orch', 'A1');
  fs.mkdirSync(worktree, { recursive: true });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] });
  const build = {
    label: 'Builder', kind: 'claude', model: 'opus', started: '2026-12-14T10:00:00.000Z', done: '2026-12-14T11:00:00.000Z', handed_back: '2026-12-14T11:00:00.000Z',
    session: { id: 'sess-b', pid: 1, log: 'builder-A1.log', at: '2026-12-14T10:00:01.000Z' }, calls: [{ at: '2026-12-14T10:30:00.000Z', text: 'Kept the name' }],
    verified: { at: '2026-12-14T11:30:00.000Z' }, summary: 'Built it.', worktree: { path: worktree, branch: 'A1', repo: at('repo') },
  };
  write(at('waves', 'w', 'agents', 'A1.json'), build);
  // The board launched the lander, under its own record's claim.
  launched('orch', 'w/A1', 'lander');
  return build;
}

test("a lander's start, progress and done act on its own record, which keeps the build's worktree and verification, and the builder's record stays as it was", async () => {
  const build = verifiedBuild();
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander', '--phase', 'landing', '--progress', 'taking up the verified build');
  assert.equal(started.code, 0, started.err);
  assert.deepEqual(record(), build);
  assert.deepEqual([lander().label, lander().done, lander().worktree, lander().verified], ['Lander', undefined, build.worktree, build.verified]);
  assert.equal(threadOf().filter((m) => m.kind === 'status').at(-1).text, 'Landing: taking up the verified build');

  assert.equal((await onOrch('builder', 'progress', 'w/A1', '--phase', 'landing', 'rebasing onto main')).code, 0);
  assert.equal(threadOf().filter((m) => m.kind === 'status').at(-1).run, lander().started);
  const done = await onOrch('builder', 'done', 'w/A1', '--next', 'Land it again');
  assert.equal(done.code, 0, done.err);
  assert.equal(typeof lander().done, 'string');
  assert.deepEqual(record(), build);
  assert.equal(itemOf().next, 'Land it again');
});

test("a resume after the land resumes the builder's own record and session, not the lander's", async () => {
  const build = verifiedBuild();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander')).code, 0);
  write(at('waves', 'w', 'agents', 'A1@lander.json'), { ...lander(), done: '2026-12-14T12:00:00.000Z', handed_back: '2026-12-14T12:00:00.000Z', session: { id: 'sess-l', pid: 2, at: '2026-12-14T11:59:00.000Z' } });
  const resumed = await onOrch('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.equal(resumed.code, 0, resumed.err);
  assert.deepEqual([record().label, record().session.id, record().rerun?.text], ['Builder', build.session.id, 'Rename the button']);
  assert.equal(lander().rerun, undefined);
});
